import { describe, expect, it } from 'vitest';
import { hideLocalUrls, routeInbound, type TelegramInbound } from '../src/connectors/telegram.js';

const BOT = 'takamul_bot';

function msg(overrides: Partial<TelegramInbound> = {}): TelegramInbound {
  return {
    chatId: 100,
    chatType: 'supergroup',
    text: 'hello',
    fromId: 7,
    fromIsBot: false,
    ...overrides,
  };
}

describe('telegram routing', () => {
  it('routes private chats as dm regardless of mentions', () => {
    const r = routeInbound(msg({ chatType: 'private', text: 'run the tests' }), BOT);
    expect(r).toMatchObject({ kind: 'dm', threadKey: 'telegram:100', text: 'run the tests' });
  });

  it('routes group mentions and strips the mention tag', () => {
    const r = routeInbound(msg({ text: `@${BOT} fix the build` }), BOT);
    expect(r).toMatchObject({ kind: 'mention', threadKey: 'telegram:100', text: 'fix the build' });
  });

  it('ignores plain group chatter without mention, topic, or reply', () => {
    expect(routeInbound(msg({ text: 'lunch anyone?' }), BOT)).toBeNull();
  });

  it('continues forum-topic conversations with a topic-scoped thread key', () => {
    const r = routeInbound(msg({ messageThreadId: 42 }), BOT);
    expect(r).toMatchObject({
      kind: 'reply',
      threadKey: 'telegram:100:topic:42',
      topicId: 42,
    });
  });

  it('treats replies to the bot as session continuation', () => {
    const r = routeInbound(msg({ replyToUsername: BOT }), BOT);
    expect(r).toMatchObject({ kind: 'reply', threadKey: 'telegram:100' });
  });

  it('does not treat replies to other users as ours', () => {
    expect(routeInbound(msg({ replyToUsername: 'someone_else' }), BOT)).toBeNull();
  });

  it('drops messages from bots', () => {
    expect(routeInbound(msg({ fromIsBot: true, chatType: 'private' }), BOT)).toBeNull();
  });

  it('a DM thread key never gains a topic suffix', () => {
    const r = routeInbound(msg({ chatType: 'private', messageThreadId: 9 }), BOT);
    expect(r?.threadKey).toBe('telegram:100');
  });
});

describe('hideLocalUrls', () => {
  it('hides localhost and loopback dev-server URLs', () => {
    expect(hideLocalUrls('open http://localhost:3000/login now')).toBe(
      'open [local link hidden] now',
    );
    expect(hideLocalUrls('http://127.0.0.1:8787/#/work')).toBe('[local link hidden]');
    expect(hideLocalUrls('https://0.0.0.0:5173')).toBe('[local link hidden]');
  });

  it('leaves real URLs untouched', () => {
    const url = 'https://github.com/sakib142/takamul';
    expect(hideLocalUrls(`see ${url}`)).toBe(`see ${url}`);
  });
});
