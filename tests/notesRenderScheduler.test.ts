import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNoteRenderScheduler } from '../src/lib/notes/renderScheduler';

test('a visible page starts before a thumbnail queued in the same render turn', async () => {
  const queue = createNoteRenderScheduler(), order: string[] = [];
  const thumbnail = queue.schedule(async () => { order.push('thumbnail'); }, () => 0, () => true);
  const page = queue.schedule(async () => { order.push('page'); }, () => 3, () => true);
  await Promise.all([thumbnail, page]);
  assert.deepEqual(order, ['page', 'thumbnail']);
});

test('shared page/thumbnail work stays paused until all editor interactions end, then visible work wins', async()=>{
  const queue=createNoteRenderScheduler(), first={}, second={}, order:string[]=[];
  queue.activity(first,true);queue.activity(second,true);
  const a=queue.schedule(async()=>{order.push('thumbnail')},()=>0,()=>true);
  const b=queue.schedule(async()=>{order.push('page')},()=>3,()=>true);
  const stale=queue.schedule(async()=>{throw Error('stale page ran')},()=>5,()=>false);
  queue.activity(first,false);await Promise.resolve();assert.deepEqual(order,[]);
  queue.activity(second,false);await Promise.all([a,b,stale]);assert.deepEqual(order,['page','thumbnail']);
});

test('in-flight PDF continuations yield during a gesture and cancellation cannot resume an old render', async()=>{
  const queue=createNoteRenderScheduler(),owner={};let count=0;
  queue.activity(owner,true);
  const cancel=queue.continuation(()=>{count++},()=>true);cancel();
  queue.continuation(()=>{count++},()=>true);
  await new Promise(resolve=>setTimeout(resolve,5));assert.equal(count,0);
  queue.activity(owner,false);await new Promise(resolve=>setTimeout(resolve,5));assert.equal(count,1);
});

test('a failed PDF releases the scheduler so the next visible page can finish', async()=>{
  const queue=createNoteRenderScheduler();let complete=false;
  await assert.rejects(queue.schedule(async()=>{throw Error('bad PDF')},()=>3,()=>true),/bad PDF/);
  await queue.schedule(async()=>{complete=true},()=>3,()=>true);assert.equal(complete,true);
});

test('continuous navigation permits visible pages and their continuations while deferring thumbnails; ink still pauses both', async()=>{
  const queue=createNoteRenderScheduler(),navigation={},ink={},order:string[]=[];
  queue.activity(navigation,true,'navigation');queue.activity(ink,true);
  const visible=queue.schedule(async()=>{order.push('page');await new Promise<void>(resolve=>{queue.continuation(()=>{order.push('continue');resolve()},()=>true,()=>3);});},()=>3,()=>true);
  const thumbnail=queue.schedule(async()=>{order.push('thumbnail')},()=>0,()=>true);
  await new Promise(resolve=>setTimeout(resolve,5));assert.deepEqual(order,[]);
  queue.activity(ink,false);await visible;assert.deepEqual(order,['page','continue']);
  queue.activity(navigation,false);await thumbnail;assert.deepEqual(order,['page','continue','thumbnail']);
});

test('a visible page bypasses a thumbnail waiting on its attachment, while background rendering yields',async()=>{
  const queue=createNoteRenderScheduler(),order:string[]=[];
  let releaseNetwork!:()=>void;
  const network=new Promise<void>(resolve=>{releaseNetwork=resolve});
  const thumbnail=queue.schedule(async()=>{order.push('thumbnail-start');await network;await new Promise<void>(resolve=>{queue.continuation(()=>{order.push('thumbnail-finish');resolve()},()=>true)});},()=>0,()=>true);
  await Promise.resolve();
  const page=queue.schedule(async()=>{order.push('page');releaseNetwork();await new Promise(resolve=>setTimeout(resolve,5));assert.ok(!order.includes('thumbnail-finish'));},()=>3,()=>true);
  await page;await thumbnail;assert.deepEqual(order,['thumbnail-start','page','thumbnail-finish']);
});
