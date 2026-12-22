import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { useTestDatabase } from './helpers/testDatabase.js';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { createReturn, RETURN_WINDOW_MS } from '../src/returnService.js';

const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const { db } = useTestDatabase({ afterMigrate: setup });
let server, base, product, second;
const users = {};
async function setup() {
  for (const [name, role] of [['buyer','CUSTOMER'],['rival','CUSTOMER'],['sales','SALES_MANAGER'],['manager','PRODUCT_MANAGER']]) {
    const user = await db.user.create({ data: { name, role, email: name+'@example.test', taxId: name, homeAddress: 'Demo street', passwordHash: 'test' } });
    const token = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: { userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now()+300000) } });
    users[name] = { id: user.id, cookie: config.cookieName+'='+token };
  }
  const category = await db.category.create({ data: { name: 'Returns test' } });
  const make = name => db.product.create({ data: { name, model: name, serialNumber: name, description: name, stockQuantity: 100, price: '10.25', warrantyStatus: 'Test', distributorInformation: 'Test', categoryId: category.id } });
  product = await make('A'); second = await make('B');
  server = createTestApp(db, { authConfig: config }).listen(0,'127.0.0.1');
  await once(server,'listening'); base = 'http://127.0.0.1:'+server.address().port;
}
after(() => new Promise(resolve => server ? server.close(resolve) : resolve()));
async function order(status = 'delivered', at = new Date()) {
  const row = await confirmApprovedOrder(db, { customerId: users.buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' }, quote: { amount:'51.25', currency:'TRY' }, items:[{productId:product.id,quantity:3},{productId:second.id,quantity:2}] });
  return db.order.update({ where:{id:row.id}, data:{status,purchasedAt:at,...(status==='cancelled'?{cancelledAt:new Date()}: {})} });
}
const request = (path, user, method='GET', body) => fetch(base+path, { method, headers: { Origin: config.allowedOrigins[0], ...(user ? { Cookie: user.cookie } : {}), ...(body ? {'Content-Type':'application/json'} : {}) }, ...(body ? {body:JSON.stringify(body)} : {}) });
const input = (qty=1, productId=product.id) => ({productId,qty,idempotencyKey:randomUUID()});
const path = o => '/api/orders/'+o.id+'/returns';

test('customer ownership, roles, delivery status, date boundary and selected order item', async () => {
  const o = await order();
  assert.equal((await request(path(o),null)).status,401);
  assert.equal((await request(path(o),users.rival)).status,404);
  assert.equal((await request(path(o),users.sales)).status,403);
  assert.equal((await request(path(o),users.rival,'POST',input())).status,404);
  assert.equal((await request(path(o),users.buyer,'POST',input(1,999999))).status,404);
  assert.equal((await request(path(o),users.buyer,'POST',input(0))).status,400);
  for (const state of ['processing','cancelled']) assert.equal((await request(path(await order(state)),users.buyer,'POST',input())).status,409);
  const now = new Date();
  const boundary = await order('delivered',new Date(now.getTime()-RETURN_WINDOW_MS));
  assert.equal((await createReturn(db,users.buyer.id,boundary.id,input(),()=>now)).request.status,'pending');
  await assert.rejects(createReturn(db,users.buyer.id,boundary.id,input(),()=>new Date(now.getTime()+1)), {status:409});
  const created = await request(path(o),users.buyer,'POST',input(2,second.id));
  assert.equal(created.status,201);
  const result = await created.json(); assert.equal(result.productId,second.id); assert.equal(result.paidAmount,'20.50');
});
test('concurrent quantities, duplicate replay and changed payload conflict; rejected frees quantity', async () => {
  const o = await order();
  const payload = input(2);
  const duplicates = await Promise.all([1,2].map(()=>request(path(o),users.buyer,'POST',payload)));
  assert.deepEqual(duplicates.map(r=>r.status).sort(),[200,201]);
  const r = await duplicates[0].json();
  assert.equal((await request(path(o),users.buyer,'POST',{...payload,qty:1})).status,409);
  const results = await Promise.all([1,2].map(()=>request(path(o),users.buyer,'POST',input())));
  assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
  assert.equal((await request('/api/sales/returns/'+r.id+'/decision',users.sales,'PATCH',{decision:'reject',reason:'Rejected'})).status,200);
  assert.equal((await request(path(o),users.buyer,'POST',input(2))).status,201);
});
test('sales queue and compare-and-set decisions; receipt has no financial or inventory effects', async () => {
  const o = await order();
  const p = await request(path(o),users.buyer,'POST',input());
  const r = await p.json(); const url = '/api/sales/returns/'+r.id;
  assert.equal((await request('/api/sales/returns',users.buyer)).status,403);
  assert.equal((await request('/api/sales/returns',users.manager)).status,403);
  assert.equal((await request(url+'/receive',users.sales,'POST')).status,409);
  const race = await Promise.all([1,2].map(()=>request(url+'/decision',users.sales,'PATCH',{decision:'approve'})));
  assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
  const before = await db.product.findUnique({where:{id:product.id}});
  const ledger = await db.mockSettlement.count();
  const receipt = await request(url+'/receive',users.sales,'POST');
  assert.equal(receipt.status,200);
  assert.equal((await receipt.json()).receivedById,users.sales.id);
  assert.equal((await request(url+'/receive',users.sales,'POST')).status,409);
  assert.equal(await db.mockSettlement.count(),ledger);
  assert.deepEqual(await db.product.findUnique({where:{id:product.id}}),before);
  const queue = await (await request('/api/sales/returns?status=received',users.sales)).json();
  assert.ok(queue.some(x=>x.id===r.id));
  const customer = await (await request(path(o),users.buyer)).json();
  assert.equal(customer.requests[0].status,'received');
});
