// Run manually from backend; not included in ordinary test discovery.
// Historical modules run with current compatible dependencies, not a full historical release.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { test, after } from 'node:test';
import express from 'express';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { seedDemo } from '../demo/helpers/demoStore.js';
import { createCheckoutRouter } from '../src/checkoutRoutes.js';
import { createApp } from '../src/app.js';
import { createTestApp } from '../test/helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { createInvoiceDocuments } from '../src/invoicePdf.js';
import batchA from '../prisma/catalog-metadata/batch-a.json' with { type: 'json' };
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const suffix = randomUUID();
const snapshots = [
 ['3418410^:backend/src/checkoutRoutes.js', 'src/.historical-checkout-' + suffix + '.js'],
 ['b1109f5^:backend/src/invoicePdf.js', 'src/.historical-invoice-' + suffix + '.js'],
];
const created = [];
after(() => { for (const path of created) unlinkSync(path); });
for (const [ref, path] of snapshots) {
 writeFileSync(path, execFileSync('git', ['show', ref]), { flag: 'wx' });
 created.push(path);
}
const oldCheckout = await import(new URL('../' + snapshots[0][1], import.meta.url));
const oldInvoice = await import(new URL('../' + snapshots[1][1], import.meta.url));
const { db, url } = useTestDatabase();
test('historical staff checkout accepted an order; fixed router rejects it', async t => {
 const { manager, lamp } = await seedDemo(db);
 const token = randomBytes(32).toString('base64url');
 const config = readAuthConfig({ APP_ORIGIN:'http://localhost:5173' });
 await db.authSession.create({data:{tokenHash:createHash('sha256').update(token).digest('hex'),userId:manager.id,expiresAt:new Date(Date.now()+300000)}});
 async function request(router) {
  const app=express();app.use(express.json());app.use('/api/checkout',router(db,config,{invoiceEmail:{deliver:async()=>({status:'disabled'})}}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try {
   const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/checkout',{method:'POST',headers:{Origin:'http://localhost:5173','Content-Type':'application/json',Cookie:config.cookieName+'='+token},body:JSON.stringify({idempotencyKey:randomUUID(),paymentToken:'mock_approve',items:[{productId:lamp.id,quantity:1}]})});
   return {status:response.status,body:await response.json()};
  } finally {await new Promise(resolve=>server.close(resolve));}
 }
 const before=await request(oldCheckout.createCheckoutRouter);
 const after=await request(createCheckoutRouter);
 assert.equal(before.status,201);assert.equal(after.status,403);
 t.diagnostic(JSON.stringify({beforeStatus:201,afterStatus:403,historicalOrderId:before.body.order.orderId}));
});
test('historical test construction fails with SMTP env; isolated test factory succeeds', t => {
 const keys=['SMTP_MODE','SMTP_HOST','SMTP_PORT','SMTP_FROM','SMTP_USER','SMTP_PASS'];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 try {
  for(const k of keys) delete process.env[k];
  Object.assign(process.env,{SMTP_MODE:'test',SMTP_HOST:'127.0.0.1',SMTP_PORT:'1025',SMTP_FROM:'shop@example.test'});
  const fake={product:{findMany:async()=>[]}};
  assert.throws(()=>createApp(fake),/requires a delivery store and mail transport/);
  assert.doesNotThrow(()=>createTestApp(fake));
  process.env.SMTP_MODE='broken';
  assert.throws(()=>createApp(fake),/SMTP_MODE/);
  assert.doesNotThrow(()=>createTestApp(fake));
  t.diagnostic('Legacy direct createApp calls fail; createTestApp succeeds with valid/invalid SMTP env; zero sends attempted.');
 } finally {for(const k of keys) if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
});
test('historical PDF has Turkish labels; fixed PDF has English labels', async t => {
 const order={id:7001,customerId:42,invoiceNumber:'INV-HISTORICAL',purchasedAt:new Date('2026-11-25T12:00:00Z'),currency:'TRY',total:'25.00',customerName:'Historical test',customerEmail:'buyer@example.test',deliveryAddress:'Test address',items:[{productId:1,name:'Test product',quantity:2,unitPrice:'12.50',lineTotal:'25.00'}]};
 async function text(module){
  const {pdf}=await module.createInvoiceDocuments(order);
  const loading=getDocument({data:new Uint8Array(pdf)});
  try {const doc=await loading.promise;return(await(await doc.getPage(1)).getTextContent()).items.map(x=>x.str).join(' ');} finally{await loading.destroy();}
 }
 const before=await text(oldInvoice),after=await text({createInvoiceDocuments});
 assert.ok(before.includes('FATURA NO'));assert.ok(before.includes('GENEL TOPLAM'));
 assert.ok(after.includes('INVOICE NUMBER'));assert.ok(after.includes('GRAND TOTAL'));
 assert.ok(!after.includes('FATURA NO'));
 t.diagnostic('Historical PDF: FATURA NO / GENEL TOPLAM. Fixed PDF: INVOICE NUMBER / GRAND TOTAL.');
});
test('seed rerun leaves existing metadata stale; explicit sync updates it once', async t => {
 const env={...process.env,DATABASE_URL:url};
 const run=(script,...args)=>execFileSync(process.execPath,['scripts/'+script,...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 run('seed-store-catalog.js');
 const row=batchA.find(x=>x.warrantyStatus);
 const where={serialNumber:row.serialNumber};
 const product=await db.product.update({where,data:{warrantyStatus:'Not specified'}});
 run('seed-store-catalog.js');
 assert.equal((await db.product.findUniqueOrThrow({where})).warrantyStatus,'Not specified');
 const applied=JSON.parse(run('sync-catalog-metadata.js','--apply'));
 const updated=await db.product.findUniqueOrThrow({where});
 assert.equal(updated.warrantyStatus,row.warrantyStatus);
 for(const field of ['id','stockQuantity','salesCount'])assert.equal(updated[field],product[field]);
 assert.equal(updated.price.toFixed(2),product.price.toFixed(2));
 assert.equal(JSON.parse(run('sync-catalog-metadata.js','--apply')).appliedFields,0);
 t.diagnostic(JSON.stringify({beforeWarranty:'Not specified',afterWarranty:updated.warrantyStatus,appliedFields:applied.appliedFields,secondApply:0}));
});
