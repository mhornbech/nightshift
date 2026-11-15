import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {runtimeFixture} from '../fixtures/opencode-runtime.js';

const developerPrompts=h=>h.calls.filter(call=>call.type==='prompt'&&call.id!=='sup').map(call=>call.id);

test('a missing project parks only that task and the remaining queue completes',async t=>{
 const h=await runtimeFixture(t);
 await fs.rmdir(h.config.tasks[0].directory);
 const original=structuredClone(h.config.tasks);
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.match(h.ns.state.tasks.a.lastReason,/ENOENT/);
 assert.equal(h.ns.state.tasks.b.status,'accepted');
 assert.equal(h.ns.state.tasks.c.status,'accepted');
 assert.deepEqual(h.config.tasks,original);
 assert.equal(h.ns.state.tasks.a.iterations,0);
});

test('developer session preparation failure does not prevent other tasks from running',async t=>{
 const h=await runtimeFixture(t);
 const session=h.api.session;
 h.api.session=async id=>{if(id==='a')throw Object.assign(Error('Task session unavailable'),{status:503});return session(id);};
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.match(h.ns.state.tasks.a.lastReason,/Task session unavailable/);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});

test('an unavailable supervisor remains a run-wide preparation failure',async t=>{
 const h=await runtimeFixture(t);
 h.api.session=async()=>{throw Error('Supervisor unavailable');};
 await assert.rejects(h.ns.run(),/Supervisor unavailable/);
 assert.deepEqual(developerPrompts(h),[]);
 assert.ok(h.ns.state.events.some(event=>event.type==='run_failed'));
});
