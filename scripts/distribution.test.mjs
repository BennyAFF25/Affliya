import test from 'node:test';
import assert from 'node:assert/strict';
import {eligible, invitation, deliver} from '../lib/distribution/core.ts';
const offer = {title:"Test @everyone",commission:12,participation_mode:"open",archived_at:null,distribute_publicly:true};
test('fail closed on exposure',()=>{
  for(const change of [{archived_at:'today'},{participation_mode:'private'},{participation_mode:null},{distribute_publicly:false},{commission:0}])
    assert.throws(()=>invitation({...offer,...change},'test'));
  assert.ok(eligible({...offer,participation_mode:'approval_required'}));
});
test('only generated referral URL and no discord mentions',async()=>{
  const content = invitation(offer,'abc');
  assert.match(content,/nettmark.com\/go\/offer\/abc/);
  assert.doesNotMatch(content,/@everyone/);
  const id = await deliver('discord','https://discord.com/api/webhooks/123/test',content,async(url,init)=>{
    assert.match(url,/wait=true/);
    assert.deepEqual(JSON.parse(init.body).allowed_mentions.parse,[]);
    return Response.json({id:'123'});
  });
  assert.equal(id,'123');
});
test('invalid webhook rejected before transport',async()=>{
  await assert.rejects(deliver('discord','https://example.org','',()=>assert.fail()),/Invalid destination/);
});
test('telegram requires acknowledgement',async()=>{
  process.env.NETTMARK_TELEGRAM_TOKEN='fixture';
  for(const reply of [new Response(null,{status:429}), Response.json({ok:false})])
    await assert.rejects(deliver('telegram','-123','test',async()=>reply));
  assert.equal(await deliver('telegram','-123','test',async()=>Response.json({result:{message_id:42}})),'42');
});
