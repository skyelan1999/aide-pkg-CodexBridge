'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, RequestGate } = require('../runtime/bridge.cjs');

async function fixture(t, behavior = 'text', options = {}) {
  const instances = [];
  const server = createServer({ key: 'test-key', maxBody: 4096, maxConcurrent: 2, timeout: 80, ...options,
    rpcFactory() {
      const rpc = { onEvent() {}, closed: false, async initialize() {},
        assertDynamicTools() { this.dynamicToolsChecked = true; if (options.toolCheckError) { const error = Error('Codex CLI 0.91.0 does not support Aide tool plugins; upgrade to Codex CLI 0.92.0 or newer. Text chat is unchanged.'); error.status = 400; throw error; } },
        async call(method, params) {
          if (method === 'config/read') return { config: { mcp_servers: { private_service: {} } } };
          if (method === 'model/list') return { data: [{ id: 'available-model', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] }] };
          if (method === 'thread/start') {
            this.thread = params;
            return { thread: { id: 'isolated-' + instances.length }, model: options.resolvedModel ?? params.model };
          }
          if (method === 'turn/interrupt' && (behavior === 'tool_usage' || behavior.startsWith('multi_tool'))) {
            this.interrupt = params;
            setImmediate(() => {
              this.onEvent({ method: 'thread/tokenUsage/updated', params: { threadId: params.threadId, tokenUsage: { modelContextWindow: options.modelContextWindow, total: { inputTokens: 100, outputTokens: 20, totalTokens: 120, cachedInputTokens: 30, reasoningOutputTokens: 8 } } } });
              this.onEvent({ method: 'turn/completed', params: { threadId: params.threadId, turn: { status: 'interrupted' } } });
            });
            return {};
          }
          if (method === 'turn/start') {
            this.input = params;
            setImmediate(() => {
              if (behavior === 'hang') return;
              if (behavior === 'native') this.onEvent({ method: 'item/started', params: { item: { type: options.nativeKind || 'commandExecution' } } });
              if (behavior === 'crash') return this.onEvent({ method: 'bridge/error', error: new Error('child died') });
              if (behavior.startsWith('multi_tool')) {
                const common = { threadId: 'isolated-' + instances.length, turnId: 'turn-1', tool: 'lookup' };
                const count = behavior === 'multi_tool_limit' ? 65 : 2;
                for (let i = 0; i < count; i++) {
                  const callId = behavior === 'multi_tool_duplicate' ? 'call-1' : 'call-' + (i + 1);
                  const tool = behavior === 'multi_tool_unknown' && i === 1 ? 'unknown' : common.tool;
                  const turnId = behavior === 'multi_tool_other_turn' && i === 1 ? 'turn-2' : common.turnId;
                  const q = i === 0 ? 'one' : 'two';
                  this.onEvent({ id: 100 + i, method: 'item/tool/call', params: { ...common, callId, tool, turnId, arguments: { q } } });
                }
                return;
              }
              if (behavior === 'tool' || behavior === 'tool_usage') return this.onEvent({ id: 100, method: 'item/tool/call', params: { threadId: behavior === 'tool_usage' ? this.threadId || 'isolated-' + instances.length : undefined, turnId: behavior === 'tool_usage' ? 'turn-1' : undefined, tool: 'lookup', callId: 'call-1', arguments: { q: '中文' } } });
              if (behavior === 'usage' || behavior === 'invalid_usage') this.onEvent({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { modelContextWindow: options.modelContextWindow, total: { inputTokens: 100, outputTokens: 20, totalTokens: behavior === 'usage' ? 120 : 999, cachedInputTokens: 30, reasoningOutputTokens: 8 } } } });
              if (behavior === 'retry') this.onEvent({ method: 'error', params: { willRetry: true, error: { message: 'Reconnecting' } } });
              if (behavior === 'capacity_always' || (behavior === 'capacity_once' && instances.indexOf(rpc) === 0)) return this.onEvent({ method: 'error', params: { willRetry: false, error: { message: 'Selected model is at capacity. Please try a different model.' } } });
              if (behavior === 'partial_capacity') {
                this.onEvent({ method: 'item/agentMessage/delta', params: { delta: 'partial' } });
                return this.onEvent({ method: 'error', params: { willRetry: false, error: { message: 'Selected model is at capacity.' } } });
              }
              this.onEvent({ method: 'item/agentMessage/delta', params: { delta: behavior === 'json' ? '{"ok":true}' : '你好' } });
              this.onEvent({ method: 'turn/completed', params: { turn: { status: behavior === 'failed' ? 'failed' : 'completed' } } });
            });
          }
        }, close() {
          this.closed = true;
          if (options.closeDelay && !this.closePromise) this.closePromise = new Promise(resolve => setTimeout(resolve, options.closeDelay));
          return this.closePromise;
        }, send() {},
      };
      instances.push(rpc); return rpc;
    } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.shutdown());
  const url = 'http://127.0.0.1:' + server.address().port;
  const post = (body, signal) => fetch(url + '/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer test-key' }, body: JSON.stringify(body), signal });
  return { server, url, post, instances };
}
const body = { model: 'available-model', messages: [{ role: 'system', content: 'be concise' }, { role: 'user', content: 'hello' }] };

test('auth, routing, models catalog', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(f.url + '/v1/models')).status, 401);
  const models = await fetch(f.url + '/v1/models', { headers: { Authorization: 'Bearer test-key' } });
  assert.equal((await models.json()).data[0].id, 'available-model');
  assert.equal(f.instances[0].closed, true);
});
test('text completion, isolated requests and tool history replay', async t => {
  const f = await fixture(t);
  assert.equal((await (await f.post(body)).json()).choices[0].message.content, '你好');
  const next = { ...body, messages: [...body.messages, { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c', content: 'result' }] };
  await f.post(next);
  assert.equal(f.instances.length, 2);
  assert.match(f.instances[1].input.input[0].text, /tool_call_id/);
  assert.equal(f.instances[0].thread.sandbox, 'read-only');
  assert.match(f.instances[0].thread.baseInstructions, /permissions and approval decisions come from Aide/);
  assert.match(f.instances[0].thread.baseInstructions, /matching tool results as execution history/);
  assert.equal(f.instances[0].thread.developerInstructions, 'be concise');
  assert.equal(f.instances[0].thread.config['mcp_servers.private_service.enabled'], false);
});
test('SSE emits chunks, terminal reason and DONE', async t => {
  const f = await fixture(t);
  const response = await f.post({ ...body, stream: true });
  const stream = await response.text();
  assert.match(stream, /你好/); assert.match(stream, /"finish_reason":"stop"/); assert.match(stream, /data: \[DONE\]/);
});
test('Codex usage is returned for text in JSON and requested SSE tails', async t => {
  const f = await fixture(t, 'usage');
  const expected = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 30 }, completion_tokens_details: { reasoning_tokens: 8 } };
  assert.deepEqual((await (await f.post(body)).json()).usage, expected);
  const stream = await (await f.post({ ...body, stream: true, stream_options: { include_usage: true } })).text();
  const chunks = stream.split('\n').filter(x => x.startsWith('data: {')).map(x => JSON.parse(x.slice(6)));
  assert.deepEqual(chunks.at(-1).usage, expected);
  assert.deepEqual(chunks.at(-1).choices, []);
  assert.doesNotMatch(await (await f.post({ ...body, stream: true })).text(), /"usage":/);
});
test('reject a different resolved model before starting a turn', async t => {
  const f = await fixture(t, 'text', { resolvedModel: 'different-model' });
  const response = await f.post(body);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error.message, /resolved model/i);
  assert.equal(f.instances[0].input, undefined);
});

test('forward the reported model context window only with valid usage', async t => {
  const f = await fixture(t, 'usage', { modelContextWindow: 258400 });
  const response = await f.post({ ...body, stream: true, stream_options: { include_usage: true } });
  const events = (await response.text()).split('\n').filter(line => line.startsWith('data: {'));
  assert.equal(JSON.parse(events.at(-1).slice(6)).usage.model_context_window, 258400);
  for (const value of [0, -1, 1.5, '258400', Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = await fixture(t, 'usage', { modelContextWindow: value });
    assert.equal((await (await invalid.post(body)).json()).usage.model_context_window, undefined);
  }
});

test('tool handoff interrupts Codex and includes reported usage', async t => {
  const f = await fixture(t, 'tool_usage', { modelContextWindow: 258400 });
  const request = { ...body, tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }] };
  const response = await (await f.post(request)).json();
  assert.equal(response.choices[0].finish_reason, 'tool_calls');
  assert.equal(response.usage.total_tokens, 120);
  assert.equal(response.usage.model_context_window, 258400);
  assert.deepEqual(f.instances[0].interrupt, { threadId: 'isolated-1', turnId: 'turn-1' });
  const stream = await (await f.post({ ...request, stream: true, stream_options: { include_usage: true } })).text();
  assert.match(stream, /"total_tokens":120/);
  assert.match(stream, /"finish_reason":"tool_calls"/);
});
test('invalid Codex counters are omitted for Aide to estimate', async t => {
  const f = await fixture(t, 'invalid_usage');
  assert.equal((await (await f.post(body)).json()).usage, undefined);
});
test('dynamic tools are returned for aide execution in JSON and SSE', async t => {
  const f = await fixture(t, 'tool');
  const request = { ...body, tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }] };
  const output = await (await f.post(request)).json();
  assert.equal(output.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(JSON.parse(output.choices[0].message.tool_calls[0].function.arguments), { q: '中文' });
  assert.equal(f.instances[0].closed, true);
  assert.equal(f.instances[0].dynamicToolsChecked, true);
  const stream = await (await f.post({ ...request, stream: true })).text();
  assert.match(stream, /"index":0,"id":"call-1"/);
});
test('old Codex CLI fails tool requests before starting a thread', async t => {
  const f = await fixture(t, 'text', { toolCheckError: true });
  const request = { ...body, tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }] };
  const response = await f.post(request);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error.message, /0.92.0 or newer/);
  assert.equal(f.instances[0].thread, undefined);
  assert.equal(f.instances[0].closed, true);
});
test('unsupported inputs and size limits fail before spawning', async t => {
  const f = await fixture(t);
  for (const invalid of [null, {}, { ...body, messages: [{ role: 'user', content: [] }] }, { ...body, tools: {} }, { ...body, n: 2 }]) assert.equal((await f.post(invalid)).status, 400);
  assert.equal((await f.post({ ...body, extra: 'x'.repeat(5000) })).status, 413);
  assert.equal(f.instances.length, 0);
});
for (const behavior of ['crash', 'failed', 'hang']) test('cleans child on ' + behavior, async t => {
  const f = await fixture(t, behavior);
  assert.equal((await f.post(body)).status, behavior === 'hang' ? 504 : 502);
  assert.equal(f.instances[0].closed, true);
});
test('client disconnect kills child', async t => {
  const f = await fixture(t, 'hang', { timeout: 5000 });
  const response = await f.post({ ...body, stream: true });
  await response.body.cancel();
  // Socket close notification is asynchronous, especially under parallel CI load.
  for (let i = 0; i < 200 && !f.instances[0].closed; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(f.instances[0].closed, true);
});
test('shutdown waits for active Codex child cleanup before returning', async t => {
  const f = await fixture(t, 'hang', { timeout: 5000, closeDelay: 100 });
  const pending = f.post(body).catch(() => null);
  for (let i = 0; i < 200 && !f.instances.length; i++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(f.instances.length, 1, 'request must own a Codex child before shutdown');
  const started = Date.now();
  await f.server.shutdown();
  assert.ok(Date.now() - started >= 90, 'shutdown must await the child close promise');
  await pending;
  assert.equal(f.instances[0].closed, true);
});
test('shutdown endpoint is authenticated and waits for loopback stop completion', async t => {
  const f = await fixture(t, 'hang', { timeout: 5000, closeDelay: 100 });
  const pending = f.post(body).catch(() => null);
  for (let i = 0; i < 200 && !f.instances.length; i++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(f.instances.length, 1, 'request must own a Codex child before shutdown');
  const unauthorized = await fetch(f.url + '/shutdown', { method: 'POST' });
  assert.equal(unauthorized.status, 401);
  const started = Date.now();
  const response = await fetch(f.url + '/shutdown', { method: 'POST', headers: { Authorization: 'Bearer test-key' } });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { closing: true });
  for (let i = 0; i < 200 && !f.instances[0].closePromise; i++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.ok(f.instances[0].closePromise, 'authenticated stop must request Codex child termination');
  await f.server.shutdown();
  assert.ok(Date.now() - started >= 90, 'shutdown must wait for child cleanup after acknowledging the stop');
  await pending;
  assert.equal(f.instances[0].closed, true);
});
test('transient upstream retry can recover', async t => {
  const f = await fixture(t, 'retry');
  assert.equal((await (await f.post(body)).json()).choices[0].message.content, '你好');
});
test('aide default text response format works in JSON and SSE', async t => {
  const f = await fixture(t);
  const request = { ...body, response_format: { type: 'text' }, temperature: 1, top_p: 1, max_tokens: 8192 };
  assert.equal((await (await f.post(request)).json()).choices[0].message.content, '你好');
  assert.match(await (await f.post({ ...request, stream: true })).text(), /data: \[DONE\]/);
});
test('JSON object output is instructed and validated', async t => {
  const f = await fixture(t, 'json');
  const output = await (await f.post({ ...body, response_format: { type: 'json_object' } })).json();
  assert.deepEqual(JSON.parse(output.choices[0].message.content), { ok: true });
  assert.match(f.instances[0].thread.developerInstructions, /valid JSON object/);
});
test('invalid JSON object output fails instead of claiming success', async t => {
  const f = await fixture(t);
  assert.equal((await f.post({ ...body, response_format: { type: 'json_object' } })).status, 502);
});
test('JSON schema maps to native outputSchema; bad formats fail before inference', async t => {
  const f = await fixture(t, 'json');
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
  assert.equal((await f.post({ ...body, response_format: { type: 'json_schema', json_schema: { name: 'test', schema } } })).status, 200);
  assert.deepEqual(f.instances[0].input.outputSchema, schema);
  for (const response_format of [{ type: 'unknown' }, { type: 'json_schema' }, { type: 'json_schema', json_schema: { schema: [] } }]) assert.equal((await f.post({ ...body, response_format })).status, 400);
});

test('aide parallel planner off uses minimum supported effort; auto inherits', async t => {
  const f = await fixture(t, 'json');
  await f.post({ ...body, reasoning_effort: 'off', response_format: { type: 'json_object' } });
  assert.equal(f.instances[0].input.effort, 'low');
  await f.post({ ...body, reasoning_effort: 'auto' });
  assert.equal('effort' in f.instances[1].input, false);
});

test('FIFO queue, bounded overflow, queued cancellation, timeout and idempotent release', async () => {
  const gate = new RequestGate(1, 2, 30);
  const active = await gate.acquire(new AbortController().signal);
  const cancel = new AbortController();
  const pending = gate.acquire(cancel.signal);
  const timed = gate.acquire(new AbortController().signal);
  const timeoutCheck = assert.rejects(timed, e => e.status === 504);
  await assert.rejects(gate.acquire(new AbortController().signal), e => e.status === 429);
  const cancelCheck = assert.rejects(pending, /Client disconnected/);
  cancel.abort(); await cancelCheck; await timeoutCheck;
  assert.equal(gate.queue.length, 0);
  const order = [];
  const a = gate.acquire(new AbortController().signal).then(release => { order.push('a'); return release; });
  const b = gate.acquire(new AbortController().signal).then(release => { order.push('b'); return release; });
  active(); active(); const releaseA = await a;
  assert.deepEqual(order, ['a']); releaseA(); (await b)();
  assert.deepEqual(order, ['a', 'b']); assert.equal(gate.active, 0);
});

const until = async predicate => {
  const deadline = Date.now() + 2000;
  while (!predicate()) { if (Date.now() > deadline) throw new Error('Condition timed out'); await new Promise(resolve => setTimeout(resolve, 5)); }
};
const finish = (rpc, text) => {
  rpc.onEvent({ method: 'item/agentMessage/delta', params: { delta: text } });
  rpc.onEvent({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
};
test('10 active HTTP requests plus FIFO overflow preserve isolated results', async t => {
  const f = await fixture(t, 'hang', { maxConcurrent: 10, maxQueue: 2, timeout: 5000 });
  const requests = Array.from({ length: 12 }, (_, i) => f.post({ ...body, messages: [{ role: 'user', content: String(i) }] }).then(r => r.json()));
  await until(() => f.instances.length === 10 && f.instances.every(r => r.input));
  assert.equal(f.instances.filter(r => !r.closed).length, 10);
  for (const rpc of f.instances.slice()) finish(rpc, JSON.parse(rpc.input.input[0].text.split('\n')[1])[0].content);
  await until(() => f.instances.length === 12 && f.instances.slice(10).every(r => r.input));
  for (const rpc of f.instances.slice(10)) finish(rpc, JSON.parse(rpc.input.input[0].text.split('\n')[1])[0].content);
  const outputs = await Promise.all(requests);
  assert.deepEqual(outputs.map(x => x.choices[0].message.content), Array.from({ length: 12 }, (_, i) => String(i)));
  assert.ok(f.instances.every(r => r.closed));
});
test('queued HTTP client cancellation never starts a child', async t => {
  const f = await fixture(t, 'hang', { maxConcurrent: 1, timeout: 5000 });
  const active = f.post(body);
  await until(() => f.instances[0]?.input);
  const controller = new AbortController();
  const queued = f.post(body, controller.signal);
  const check = assert.rejects(queued, /abort/i);
  await new Promise(resolve => setTimeout(resolve, 20)); controller.abort(); await check;
  await new Promise(resolve => setTimeout(resolve, 20));
  finish(f.instances[0], 'done'); await active;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.instances.length, 1);
});
test('pre-output capacity error retries with fresh child inside the same request', async t => {
  const f = await fixture(t, 'capacity_once', { capacityRetryDelay: 1, timeout: 1000 });
  const result = await (await f.post(body)).json();
  assert.equal(result.choices[0].message.content, '你好');
  assert.equal(f.instances.length, 2); assert.ok(f.instances.every(r => r.closed));
});
test('capacity retries are bounded and never repeat partial output', async t => {
  const f = await fixture(t, 'capacity_always', { capacityRetryDelay: 1, timeout: 1000 });
  assert.equal((await f.post(body)).status, 502); assert.equal(f.instances.length, 3);
  const partial = await fixture(t, 'partial_capacity', { capacityRetryDelay: 1, timeout: 1000 });
  assert.equal((await partial.post(body)).status, 502); assert.equal(partial.instances.length, 1);
});
test('deadline cancels capacity backoff without starting another child', async t => {
  const f = await fixture(t, 'capacity_always', { capacityRetryDelay: 100, timeout: 30 });
  assert.equal((await f.post(body)).status, 504);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(f.instances.length, 1);
});

test('configured inference deadline permits a long silent turn and emits empty streaming deltas', async t => {
  const f = await fixture(t, 'hang', { timeout: 60, inferenceTimeout: 1000, heartbeatMs: 20 });
  const response = await f.post({ ...body, stream: true });
  const result = response.text();
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(f.instances[0].closed, false);
  finish(f.instances[0], 'done');
  const events = (await result).split('\n').filter(x => x.startsWith('data: {')).map(x => JSON.parse(x.slice(6)));
  assert.ok(events.some(e => e.choices[0].finish_reason == null && Object.keys(e.choices[0].delta).length === 0));
  assert.equal(events.filter(e => e.choices[0].delta.content).map(e => e.choices[0].delta.content).join(''), 'done');
  assert.equal(events.at(-1).choices[0].finish_reason, 'stop');
  assert.equal(f.instances[0].closed, true);
});

test('inference deadline still terminates a silent child and releases its slot', async t => {
  const f = await fixture(t, 'hang', { maxConcurrent: 1, timeout: 2000, inferenceTimeout: 100 });
  for (let i = 0; i < 2; i++) {
    const response = await f.post(body);
    assert.equal(response.status, 504);
    assert.match((await response.json()).error.message, /timed out/);
    assert.equal(f.instances[i].closed, true);
  }
});


test('bridge disables native Codex execution surfaces while keeping Aide tools', async t => {
  const f = await fixture(t);
  const request = { ...body, tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }] };
  await f.post(request);
  const config = f.instances[0].thread.config;
  for (const feature of ['shell_tool', 'unified_exec', 'code_mode', 'code_mode_host', 'code_mode_only', 'view_image', 'image_generation', 'apps', 'multi_agent']) {
    assert.equal(config['features.' + feature], false, feature + ' must be disabled');
  }
  assert.equal(f.instances[0].thread.dynamicTools[0].name, 'lookup');
});

test('unexpected native execution items fail closed', async t => {
  for (const nativeKind of ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'imageView', 'codeMode']) {
    const f = await fixture(t, 'native', { nativeKind });
    const response = await f.post(body);
    assert.equal(response.status, 502, nativeKind);
    assert.match((await response.json()).error.message, /native Codex tools/i);
  }
});


test('multiple dynamic tools are returned to Aide in order', async t => {
  const f = await fixture(t, 'multi_tool');
  const request = { ...body, tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }] };
  const response = await f.post(request);
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(result.choices[0].message.tool_calls.map(c => [c.id, c.function.name, JSON.parse(c.function.arguments).q]),
    [['call-1', 'lookup', 'one'], ['call-2', 'lookup', 'two']]);
  assert.deepEqual(f.instances[0].interrupt, { threadId: 'isolated-1', turnId: 'turn-1' });
});

test('multiple tool calls preserve order in streaming responses', async t => {
  const f = await fixture(t, 'multi_tool');
  const request = { ...body, stream: true, tools: [{ type: 'function', function: { name: 'lookup' } }] };
  const response = await f.post(request);
  assert.equal(response.status, 200);
  const events = (await response.text()).split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
  const calls = events.flatMap(e => e.choices?.[0]?.delta?.tool_calls || []);
  assert.deepEqual(calls.map(c => [c.index, c.id, JSON.parse(c.function.arguments).q]), [[0, 'call-1', 'one'], [1, 'call-2', 'two']]);
  assert.ok(events.some(e => e.choices?.[0]?.finish_reason === 'tool_calls'));
});

test('invalid multiple tool calls fail closed', async t => {
  for (const [behavior, message] of [
    ['multi_tool_duplicate', /duplicate/i],
    ['multi_tool_unknown', /unknown/i],
    ['multi_tool_other_turn', /another turn/i],
    ['multi_tool_limit', /exceeds limits/i],
  ]) {
    const f = await fixture(t, behavior);
    const response = await f.post({ ...body, tools: [{ type: 'function', function: { name: 'lookup' } }] });
    assert.equal(response.status, 502, behavior);
    assert.match((await response.json()).error.message, message);
  }
});
