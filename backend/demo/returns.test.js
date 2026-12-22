import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
const { db } = useTestDatabase();

test('Customer request, sales review and receipt in the real browser', async t => {
  const { origin, browser } = await startDemo(t, db);
  const { buyer, rival, lamp } = await seedDemo(db);
  const sales = await db.user.create({ data: { name:'sales', email:'sales@example.test', role:'SALES_MANAGER', passwordHash:buyer.passwordHash, taxId:'sales',homeAddress:'Demo' } });
  const order = await confirmApprovedOrder(db, { customerId:buyer.id,idempotencyKey:randomUUID(),payment:{status:'approved'},quote:{amount:'25.00',currency:'TRY'},items:[{productId:lamp.id,quantity:2}] });
  await db.order.update({where:{id:order.id},data:{status:'delivered'}});
  const shop = await (await browser.newContext({baseURL:origin})).newPage();
  const manager = await (await browser.newContext({baseURL:origin})).newPage();
  const other = await (await browser.newContext({baseURL:origin})).newPage();
  async function login(page,user,path) {
    await page.goto(path); await page.waitForURL(/\/login$/);
    await page.getByLabel('Email address').fill(user.email);
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
  }
  await login(shop,buyer,'/orders');
  await shop.getByLabel('Return quantity').fill('1');
  await shop.getByRole('button',{name:'Request return'}).click();
  await shop.getByText('pending',{exact:true}).waitFor();
  await login(other,rival,'/orders');
  await other.getByText('You have no orders yet.').waitFor();
  assert.equal((await other.request.get('/api/orders/'+order.id+'/returns')).status(),404);
  await login(manager,sales,'/sales/returns');
  await manager.getByRole('link',{name:'Returns',exact:true}).click();
  await manager.getByRole('heading',{name:'Return requests'}).waitFor();
  await manager.getByLabel('Decision reason').fill('Eligible');
  await manager.getByRole('button',{name:'Approve',exact:true}).click();
  await manager.getByLabel('Physical item received').check();
  await manager.getByRole('button',{name:'Confirm receipt'}).click();
  await manager.getByText('Physical receipt recorded; refund not yet executed.').waitFor();
  await shop.reload();
  await shop.getByText('received',{exact:true}).waitFor();
  assert.equal(await db.mockSettlement.count(),0);
});
