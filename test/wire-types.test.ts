// The types name what the server's api/openapi.json names. `npm run typecheck`
// is the test: a field missing in the type is an error here.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Attachment, Channel, Embed, ForumTag, Message, ReplyPreview } from '../src/index.ts'

test('fields of messages and channels a bot can read', () => {
  const at = '2026-12-25T10:00:00Z'
  const tag: ForumTag = { id: 't', channel_id: 'c', name: 'bug', emoji: '🐛', color: 'red', position: 1, moderated: false, created_at: at }
  const picture: Attachment = {
    id: 'a', url: '/media/a', mime_type: 'image/png', original_filename: 'a.png', size_bytes: 9, is_deleted: false, width: 640, height: 480,
  }
  const quoted: ReplyPreview = { id: 'm0', deleted: false, attachments_removed: true }
  const card: Embed = { title: 'Lounge', talk_id: 'k', call: 'missed' }
  const post: Pick<Message, 'tags' | 'attachments' | 'reply_to' | 'embeds'> = { tags: [tag], attachments: [picture], reply_to: quoted, embeds: [card] }
  const channel: Pick<Channel, 'auto_delete_days' | 'auto_delete_hours' | 'auto_delete_scope' | 'auto_delete_follows_default'> = {
    auto_delete_days: 1, auto_delete_hours: 36, auto_delete_scope: 'all', auto_delete_follows_default: false,
  }
  assert.equal(post.tags?.[0]?.name, 'bug')
  assert.equal(channel.auto_delete_hours, 36)
})
