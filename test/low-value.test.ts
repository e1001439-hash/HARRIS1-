import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.js';
import { Store } from '../src/store.js';
import { Worker } from '../src/worker.js';
import { LOW_VALUE_THANKS_WORDS, lowValueReason } from '../src/low-value.js';
import { loadQuickReplies } from '../src/quick-replies.js';
import { createTestDatabase } from './database.js';
import type { LineEvent } from '../src/types.js';

const owner = `U${'1'.repeat(32)}`, customer = `U${'2'.repeat(32)}`;
const textEvent = (text: string, id = 't'): LineEvent => ({ type: 'message', webhookEventId: id, timestamp: Date.now(), replyToken: 'rt', source: { type: 'user', userId: customer }, message: { type: 'text', text } });
const reason = (text: string) => lowValueReason(textEvent(text));

test('stickers are sticker_only even if text is present', () => {
  assert.equal(lowValueReason({ ...textEvent('謝謝'), message: { type: 'sticker', stickerId: '1' } }), 'sticker_only');
  assert.equal(lowValueReason({ ...textEvent(''), message: { type: 'sticker' } }), 'sticker_only');
});

test('emoji, LINE emoji, punctuation and whitespace are emoji_only', () => {
  for (const text of ['', '   ', '\n\t', '!!!', '！！！', '。。。', '~~~', '～～', '…', '👍', '😂🙏', '❤️', '👍🏻', '1️⃣', '$', '$$', '$ $', '😊～', '^^', ':)', '（）']) {
    assert.equal(reason(text), 'emoji_only', JSON.stringify(text));
  }
  assert.equal(lowValueReason({ ...textEvent('$'), message: { type: 'text', text: '$', emojis: [{ index: 0, productId: 'x', emojiId: '001' }] } }), 'emoji_only');
});

test('each thanks word with punctuation or emoji is thanks_only, including combinations', () => {
  for (const word of LOW_VALUE_THANKS_WORDS) {
    for (const text of [word, `  ${word}  `, `${word}!!!`, `${word}！`, `${word}。`, `${word}~~~`, `～${word}～`, `${word}🙏`, `🙏${word}😊`, word.toUpperCase()]) {
      assert.equal(reason(text), 'thanks_only', JSON.stringify(text));
    }
  }
  for (const text of ['謝謝你辛苦了', '感謝感恩', 'thx thanks', '拜拜晩安', '晚安拜拜', '謝謝謝謝', 'bye bye', '3Q thx', '辛苦了，謝謝！', '感恩🙏謝謝', 'thank you thank you', '  thank   you  ', 'THX!!!', 'Thanks', 'BYE']) {
    assert.equal(reason(text), 'thanks_only', JSON.stringify(text));
  }
});

test('掰掰, 掰, 881 and 謝謝啦 are skipped by codepoint; U+6380 is absent from src', async () => {
  assert.equal(reason('\u63b0\u63b0'), 'thanks_only');
  assert.equal(reason('\u63b0'), 'thanks_only');
  assert.equal(reason('\u63b0\u63b0～'), 'thanks_only');
  assert.equal(reason('881'), 'thanks_only');
  assert.equal(reason('881!'), 'thanks_only');
  assert.equal(reason('謝謝啦'), 'thanks_only');
  assert.equal(reason('謝謝啦！'), 'thanks_only');
  assert.equal(reason('881?'), null);
  assert.equal(reason('1881'), null);
  assert.ok(LOW_VALUE_THANKS_WORDS.includes('\u63b0\u63b0'));
  assert.ok(LOW_VALUE_THANKS_WORDS.includes('\u63b0'));
  assert.equal(LOW_VALUE_THANKS_WORDS.some(word => word.includes('\u6380')), false);
  const paths: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else paths.push(path);
    }
  };
  await walk('src');
  for (const path of paths) assert.equal((await readFile(path, 'utf8')).includes('\u6380'), false, path);
});

test('confirmations and thanks mixed with them still relay', () => {
  for (const text of ['好', '好的', 'OK', 'ok', '可以', '收到', '嗯嗯', '嗯', '對', '沒問題', '好的！', 'OK!', '好的謝謝', '好的，謝謝！', '好的謝謝🙏', 'OK感謝', 'ok 感謝', 'Ok謝謝', '可以謝謝', '收到，謝謝', '嗯嗯謝謝', '嗯 謝謝', '對，謝謝', '沒問題謝謝', '感謝OK', '謝謝好的']) {
    assert.equal(reason(text), null, JSON.stringify(text));
  }
});

test('digits, question marks and other words still relay', () => {
  for (const text of ['3', '12/5', '下午3點', '謝謝15:00', '1個人', '3Q3', 'Q3', '13Q', '謝謝?', '謝謝？', '好嗎？', 'thank you?', '在嗎？', '?', '？', '你好', '你好謝謝', '我想預約', '地址', '在嗎', '哈哈', '謝謝謝', 'thanksx', '剪髮多少錢']) {
    assert.equal(reason(text), null, JSON.stringify(text));
  }
});

test('images, video, audio, files, location, postbacks and follows are unchanged', () => {
  for (const type of ['image', 'video', 'audio', 'file', 'location']) {
    assert.equal(lowValueReason({ ...textEvent(''), message: { type, id: '1' } }), null, type);
  }
  assert.equal(lowValueReason({ type: 'postback', webhookEventId: 'p', timestamp: 1, source: { type: 'user', userId: customer }, postback: { data: 'x' } }), null);
  assert.equal(lowValueReason({ type: 'follow', webhookEventId: 'f', timestamp: 1, source: { type: 'user', userId: customer } }), null);
});

test('flag off relays everything; flag on skips low-value only and never auto-replies', async () => {
  const rules = await loadQuickReplies('knowledge/quick-replies.json');
  const received: { body: { event?: { message?: { type?: string; text?: string } } } }[] = [];
  const server = createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { received.push({ body: JSON.parse(b) }); res.end('{}'); }); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const db = await createTestDatabase();
  const store = new Store(db);
  const config = loadConfig({
    DATABASE_URL: 'local', LINE_CHANNEL_SECRET: 's', LINE_CHANNEL_ACCESS_TOKEN: 't', OWNER_LINE_USER_ID: owner, BOT_MODE: 'live',
    CUSTOMER_REPLY_MODE: 'relay', RELAY_URL: 'https://relay.example/hook', RELAY_SECRET: 'x'.repeat(20), RELAY_SKIP_STICKERS: 'false', OWNER_LINE_NOTIFY: 'false',
  });
  config.relayUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/hook`;
  assert.equal(config.relaySkipLowValue, false);
  const replies: string[] = [];
  const pushes: string[] = [];
  const worker = new Worker({
    store, config, knowledge: '', quickReplies: rules, ai: { async generate() { throw new Error('no ai'); } },
    line: { async reply(_t, text) { replies.push(text); }, async push(to) { pushes.push(to); }, async profile() { return { displayName: '小美' }; } },
  });
  let n = 0;
  const logs: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
  const run = async (event: LineEvent) => { await store.ingest([event], owner); await worker.tick(); };
  const msg = (text: string): LineEvent => ({ type: 'message', webhookEventId: `m${n++}`, timestamp: Date.now(), replyToken: `r${n}`, source: { type: 'user', userId: customer }, message: { type: 'text', text } });
  const typed = (type: string): LineEvent => ({ type: 'message', webhookEventId: `m${n++}`, timestamp: Date.now(), replyToken: `r${n}`, source: { type: 'user', userId: customer }, message: { type } });
  try {
    await run(typed('sticker'));
    await run(msg('👍👍'));
    await run(msg('謝謝你'));
    await run(typed('image'));
    assert.equal(received.length, 4);
    assert.deepEqual(received.map(item => item.body.event?.message?.type), ['sticker', 'text', 'text', 'image']);
    assert.equal(received[2]!.body.event?.message?.text, '謝謝你');
    assert.deepEqual(replies, []);
    assert.deepEqual(logs.filter(line => line.startsWith('skip_relay:')), []);

    config.customerReplyMode = 'hybrid';
    config.relaySkipLowValue = true;
    const before = received.length;
    await run(typed('sticker'));
    await run(msg('😊'));
    await run(msg('\u63b0\u63b0'));
    await run(msg('881'));
    await run(msg('謝謝啦'));
    await run(msg('謝啦～'));
    await run(msg('你好'));
    await run(msg('好的謝謝'));
    await run(msg('3點可以'));
    await run(msg('在嗎？'));
    await run(typed('image'));
    await run(msg('地址在哪'));
    const skipped = logs.filter(line => line.startsWith('skip_relay:'));
    assert.deepEqual(skipped, ['skip_relay: sticker_only', 'skip_relay: emoji_only', 'skip_relay: thanks_only', 'skip_relay: thanks_only', 'skip_relay: thanks_only', 'skip_relay: thanks_only']);
    assert.equal(logs.some(line => line.includes(customer) || line.includes('謝謝') || line.includes('好的') || line.includes('881')), false);
    const relayed = received.slice(before).map(item => item.body.event?.message);
    assert.deepEqual(relayed.map(item => item?.type === 'text' ? item.text : item?.type), ['你好', '好的謝謝', '3點可以', '在嗎？', 'image']);
    assert.equal(replies.length, 1);
    assert.match(replies[0]!, /明華一路177號/);
    assert.deepEqual(pushes, []);

    config.customerReplyMode = 'relay';
    const relayBefore = received.length;
    const replyBefore = replies.length;
    await run(msg('感恩'));
    await run(typed('video'));
    assert.deepEqual(logs.filter(line => line.startsWith('skip_relay:')).slice(-1), ['skip_relay: thanks_only']);
    assert.equal(received.length, relayBefore + 1);
    assert.equal(received.at(-1)!.body.event?.message?.type, 'video');
    assert.equal(replies.length, replyBefore);
  } finally {
    console.log = original;
    await db.close();
    server.close();
  }
});
