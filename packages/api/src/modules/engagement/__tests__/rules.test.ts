import { describe, expect, it } from 'vitest';

import { PERMISSION_MATRIX } from '../../../core/permissions';
import {
  attachmentPrefix,
  cleanMessageBody,
  imageExtension,
  isAttachmentKeyOf,
  MESSAGE_LIMITS,
  RATE_WINDOWS,
  rateKeys,
  validateImage,
} from '../rules';
import { canSendIn, CONVERSATION_STATUSES } from '../transitions';

const CONV = '5b0b6f0e-8d0c-4d7a-9a52-0d3a6a0c1111';

describe('cleanMessageBody', () => {
  it.each([
    ['  hello  ', 'hello'],
    ['a\r\nb', 'a\nb'],
    ['a\r\n\r\n\r\n\r\nb', 'a\n\nb'],
    ['trailing   \nspaces', 'trailing\nspaces'],
    ['<b>bold</b> text', 'bold text'],
    ['<script>alert(1)</script>safe', 'safe'],
    ['zero​width‮bidi﻿', 'zerowidthbidi'],
    ['nul\u0000ctrl\u0007', 'nulctrl'],
    ['I <3 this flat', 'I <3 this flat'],
    ['1 < 2 and 3 > 2', '1 < 2 and 3 > 2'],
    ['ሰላም፣ ቤቱ አለ?', 'ሰላም፣ ቤቱ አለ?'],
    ['tab\there', 'tab\there'],
  ])('%j -> %j', (input, expected) => {
    expect(cleanMessageBody(input)).toBe(expected);
  });

  it('returns null for nothing left, and for a non-string', () => {
    expect(cleanMessageBody('   \n\t ')).toBeNull();
    expect(cleanMessageBody('<br>')).toBeNull();
    expect(cleanMessageBody('​​')).toBeNull();
    expect(cleanMessageBody(null)).toBeNull();
    expect(cleanMessageBody(42)).toBeNull();
  });

  it('does not truncate: the caller refuses an over-long body', () => {
    expect(cleanMessageBody('x'.repeat(5000))).toHaveLength(5000);
  });
});

describe('attachment keys', () => {
  it('lives under messages/<conversation>/ and nowhere else', () => {
    expect(attachmentPrefix(CONV)).toBe(`messages/${CONV}/`);
    expect(isAttachmentKeyOf(CONV, `messages/${CONV}/abc-123.png`)).toBe(true);
    expect(isAttachmentKeyOf(CONV, `messages/other/abc.png`)).toBe(false);
    expect(isAttachmentKeyOf(CONV, `messages/${CONV}/../abc.png`)).toBe(false);
    expect(isAttachmentKeyOf(CONV, `messages/${CONV}/sub/abc.png`)).toBe(false);
    expect(isAttachmentKeyOf(CONV, `listings/${CONV}/abc.png`)).toBe(false);
    expect(isAttachmentKeyOf(CONV, `messages/${CONV}/${'a'.repeat(300)}.png`)).toBe(false);
    expect(isAttachmentKeyOf(CONV, `messages/${CONV}/a b.png`)).toBe(false);
  });

  it('accepts JPG, PNG and WebP up to 10 MB', () => {
    expect(validateImage('image/jpeg', 1)).toBeNull();
    expect(validateImage('image/png', 10 * 1024 * 1024)).toBeNull();
    expect(validateImage('image/webp', 1000)).toBeNull();
    expect(validateImage('image/gif', 1000)).toBe('unsupported_format');
    expect(validateImage('application/pdf', 1000)).toBe('unsupported_format');
    expect(validateImage('image/png', 10 * 1024 * 1024 + 1)).toBe('file_too_large');
    expect(validateImage('image/png', 0)).toBe('file_too_large');
    expect([imageExtension('image/jpeg'), imageExtension('image/png'), imageExtension('image/webp'), imageExtension('image/gif')]).toEqual(['jpg', 'png', 'webp', null]);
  });
});

describe('limits (spec engagement §1 Safety, decision R10)', () => {
  it('are the spec numbers', () => {
    expect(MESSAGE_LIMITS).toEqual({ messagesPerMinute: 30, newConversationsPerHour: 10, newConversationsPerDay: 50 });
    expect(RATE_WINDOWS.messages).toEqual({ limit: 30, windowMs: 60_000 });
    expect(RATE_WINDOWS.conversationsHour).toEqual({ limit: 10, windowMs: 3_600_000 });
    expect(RATE_WINDOWS.conversationsDay).toEqual({ limit: 50, windowMs: 86_400_000 });
  });

  it('use one Redis key per person and kind', () => {
    const keys = [rateKeys.messages('a'), rateKeys.uploads('a'), rateKeys.conversationsHour('a'), rateKeys.conversationsDay('a'), rateKeys.messages('b')];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('conversation status', () => {
  it('only an open thread accepts messages', () => {
    expect(CONVERSATION_STATUSES).toEqual(['open', 'closed', 'blocked']);
    expect(CONVERSATION_STATUSES.filter(canSendIn)).toEqual(['open']);
  });
});

describe('the matrix keys the engagement service asks', () => {
  it('exist, in the right mode', () => {
    expect(PERMISSION_MATRIX['conversation.read'].mode).toBe('read');
    for (const key of ['conversation.start', 'message.send', 'user.block', 'report.resolve'] as const) expect(PERMISSION_MATRIX[key].mode).toBe('write');
    expect(PERMISSION_MATRIX['conversation.read_reported'].mode).toBe('read');
  });
});
