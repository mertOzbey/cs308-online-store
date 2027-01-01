// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import '@testing-library/jest-dom/vitest'
import SupportAgentPage from './SupportAgentPage.jsx'

const api=vi.hoisted(()=>({getAccount:vi.fn(),establishSupportIdentity:vi.fn(),listSupportQueue:vi.fn(),listSupportConversations:vi.fn(),claimSupportConversation:vi.fn(),getSupportMessages:vi.fn(),getSupportContext:vi.fn(),openSupportEvents:vi.fn(),openSupportQueueEvents:vi.fn(),sendSupportMessage:vi.fn(),downloadSupportAttachment:vi.fn(),closeSupportConversation:vi.fn()}))
vi.mock('../api/auth.js',()=>({getAccount:api.getAccount}))
vi.mock('../api/support.js',()=>api)
const agent={id:4,role:'SUPPORT_AGENT'}
const conversation={id:7,status:'claimed',lastSequence:1,createdAt:'2027-01-01T10:00:00Z',updatedAt:'2027-01-01T10:00:00Z'}
const attachment={id:3,name:'attachment-3.pdf',contentType:'application/pdf',size:12}
const context={source:'store',asOf:'2027-01-01T10:00:00Z',customer:{profile:{id:1,name:'Private Audit Buyer'},cart:{items:[]},orders:[],favorites:[]}}
let streams
function stream(kind){
 const listeners=new Map()
 const source={kind,close:vi.fn(),addEventListener:(name,handler)=>listeners.set(name,handler),emit:(name,data)=>listeners.get(name)?.({data:JSON.stringify(data)})}
 streams.push(source)
 return source
}
beforeEach(()=>{
 vi.clearAllMocks();streams=[]
 api.getAccount.mockResolvedValue(agent)
 api.establishSupportIdentity.mockResolvedValue({kind:'SUPPORT_AGENT'})
 api.listSupportQueue.mockResolvedValue({conversations:[],hasMore:false,nextAfter:0})
 api.listSupportConversations.mockResolvedValue({conversations:[conversation],hasMore:false,nextAfter:7})
 api.getSupportMessages.mockResolvedValue({conversation,messages:[{sequence:1,sender:'owner',body:'Private customer message',createdAt:conversation.createdAt,attachment}],hasMore:false,nextAfter:1})
 api.getSupportContext.mockResolvedValue(context)
 api.openSupportEvents.mockImplementation(()=>stream('chat'))
 api.openSupportQueueEvents.mockImplementation(()=>stream('queue'))
 api.downloadSupportAttachment.mockResolvedValue(new Blob(['test PDF']))
 api.closeSupportConversation.mockResolvedValue({...conversation,status:'closed'})
 Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=> 'blob:local-test')})
 Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()})
 vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{})
})
afterEach(()=>{cleanup();vi.restoreAllMocks()})
async function openConversation(){
 render(<SupportAgentPage account={agent}/> )
 const select=await screen.findByRole('button',{name:/Conversation #7/})
 fireEvent.click(select)
 await screen.findByText('Private Audit Buyer')
 await waitFor(()=>expect(streams.some(s=>s.kind==='chat')).toBe(true))
 return select
}
it('shows working close and back controls for the selected conversation',async()=>{
 await openConversation()
 expect(screen.getByRole('button',{name:'Close conversation',exact:true})).toBeEnabled()
 fireEvent.click(screen.getByRole('button',{name:'Back to queue',exact:true}))
 expect(screen.queryByText('Private Audit Buyer')).not.toBeInTheDocument()
})
it('downloads an attachment and releases its request when leaving the conversation',async()=>{
 await openConversation()
 fireEvent.click(screen.getByRole('button',{name:'Download attachment-3.pdf'}))
 await waitFor(()=>expect(api.downloadSupportAttachment).toHaveBeenCalledWith(7,attachment,expect.objectContaining({signal:expect.any(AbortSignal)})))
 await waitFor(()=>expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1))
})
it('refreshes the visible customer context when the conversation changes',async()=>{
 await openConversation()
 api.getSupportContext.mockResolvedValue({...context,customer:{...context.customer,cart:{items:[{productId:8,name:'Audit Cart Lamp',quantity:2,unitPrice:'12.50'}]}}})
 act(()=>streams.find(s=>s.kind==='chat').emit('conversation',{...conversation,updatedAt:'2027-01-01T10:00:01Z'}))
 await screen.findByText(/Audit Cart Lamp/)
})
it('keeps the selected conversation loaded when its assigned row is clicked again',async()=>{
 const select=await openConversation()
 fireEvent.click(select)
 expect(screen.getByText('Private Audit Buyer')).toBeInTheDocument()
 expect(screen.getByText('Private customer message')).toBeInTheDocument()
})
it('clears private context and messages when live support authorization ends',async()=>{
 await openConversation()
 act(()=>streams.find(s=>s.kind==='chat').emit('authorization-ended',{}))
 expect(screen.queryByText('Private Audit Buyer')).not.toBeInTheDocument()
 expect(screen.queryByText('Private customer message')).not.toBeInTheDocument()
 expect(screen.getByRole('button',{name:'Send message',exact:true})).toBeDisabled()
})
it('closes the selected conversation through the real action handler',async()=>{
 await openConversation()
 fireEvent.click(screen.getByRole('button',{name:'Close conversation',exact:true}))
 await waitFor(()=>expect(api.closeSupportConversation).toHaveBeenCalledWith(7,expect.any(Object)))
 await waitFor(()=>expect(screen.getByRole('button',{name:'Send message',exact:true})).toBeDisabled())
})
it('retries failed context loading without clearing the active conversation',async()=>{
 api.getSupportContext.mockRejectedValueOnce(new Error('Context connection failed'))
 render(<SupportAgentPage account={agent}/> )
 fireEvent.click(await screen.findByRole('button',{name:/Conversation #7/}))
 await screen.findByText('Context connection failed')
 fireEvent.click(screen.getByRole('button',{name:'Refresh context',exact:true}))
 await screen.findByText('Private Audit Buyer')
 expect(screen.queryByText('Context connection failed')).not.toBeInTheDocument()
})
it('clears the selected customer when queue authorization is revoked',async()=>{
 await openConversation()
 act(()=>streams.find(s=>s.kind==='queue').emit('authorization-ended',{}))
 expect(screen.queryByText('Private Audit Buyer')).not.toBeInTheDocument()
 expect(screen.queryByText('Private customer message')).not.toBeInTheDocument()
 expect(screen.getByText('Support access ended. Sign in again.')).toBeInTheDocument()
})
it('aborts an unfinished attachment request on back navigation',async()=>{
 api.downloadSupportAttachment.mockImplementation((_id,_attachment,{signal})=>new Promise((_resolve,reject)=>{
  signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true})
 }))
 await openConversation()
 fireEvent.click(screen.getByRole('button',{name:'Download attachment-3.pdf'}))
 await waitFor(()=>expect(api.downloadSupportAttachment).toHaveBeenCalledTimes(1))
 const signal=api.downloadSupportAttachment.mock.calls[0][2].signal
 fireEvent.click(screen.getByRole('button',{name:'Back to queue',exact:true}))
 expect(signal.aborted).toBe(true)
})
