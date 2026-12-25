import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { addBotLink, decodeManifest, encodeManifest, Permissions, VERSION, type CommandInput, type Manifest } from '../src/index.ts'

const manifest: Manifest = {
  manifest_version: 1,
  name: 'Mnemo',
  description: 'Answers questions and keeps notes ✓ 📝',
  homepage: 'https://github.com/mnema-xyz/talk-mnemo-bot',
  intents: ['GUILDS', 'GUILD_MESSAGES'],
  permissions: ['view_channel', 'send_messages', 'add_reactions'],
  commands: [
    { name: 'ask', description: 'Ask Mnemo something', options: [{ name: 'question', description: 'Your question', type: 3, required: true }] },
  ],
}

describe('add link', () => {
  test('puts the manifest as base64url JSON into the fragment', () => {
    const link = addBotLink('https://talk.example.org/', manifest)
    const prefix = 'https://talk.example.org/admin/bots/add#manifest='
    assert.ok(link.startsWith(prefix))
    const encoded = link.slice(prefix.length)
    assert.match(encoded, /^[A-Za-z0-9_-]+$/)
    assert.equal(encoded, encodeManifest(manifest))
    assert.deepEqual(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')), manifest)
    assert.deepEqual(decodeManifest(encoded), manifest)
  })

  test('refuses a manifest the server would refuse', () => {
    assert.throws(() => encodeManifest({ ...manifest, manifest_version: 2 as never }), /manifest_version/)
    assert.throws(() => encodeManifest({ ...manifest, name: 'x'.repeat(25) }), /name/)
    assert.throws(() => encodeManifest({ ...manifest, homepage: 'http://example.org' }), /https/)
    assert.throws(() => encodeManifest({ ...manifest, avatar: 'https://example.org/a.png' }), /data: URL/)
    assert.throws(() => encodeManifest({ ...manifest, commands: [{ name: 'Ask', description: 'x' }] }), /command name/)
  })

  // The server takes a decimal string, a list of keys or null; a JSON number is a 400.
  const permissions: [string, CommandInput['default_member_permissions'], unknown][] = [
    ['a Permissions constant', Permissions.BanMembers, '524288'],
    ['a sum of them', Permissions.BanMembers | Permissions.ManageMessages, '524320'],
    ['a number', 524288, '524288'],
    ['0n (administrators only)', 0n, '0'],
    ['a string', '6', '6'],
    ['a list of keys', ['ban_members'], ['ban_members']],
    ['null', null, null],
  ]
  for (const [what, given, sent] of permissions) {
    test(`default_member_permissions in a manifest: ${what}`, () => {
      const commands = [{ name: 'ban', description: 'Bans a member', default_member_permissions: given }]
      const link = addBotLink('https://talk.example.org', { ...manifest, commands })
      assert.deepEqual(decodeManifest(link.split('#manifest=')[1]!).commands, [{ ...commands[0], default_member_permissions: sent }])
      assert.equal(commands[0]!.default_member_permissions, given, 'the caller keeps its manifest')
    })
  }

  test('a command may be an instance of a class with toJSON', () => {
    class Ban {
      name = 'ban'
      description = 'Bans a member'
      default_member_permissions = Permissions.BanMembers
      toJSON() {
        return { name: this.name, description: 'as JSON', default_member_permissions: this.default_member_permissions }
      }
    }
    assert.deepEqual(decodeManifest(encodeManifest({ ...manifest, commands: [new Ban()] })).commands, [
      { name: 'ban', description: 'as JSON', default_member_permissions: '524288' },
    ])
  })

  test('the example manifest is valid', () => {
    const example = JSON.parse(readFileSync(new URL('../examples/manifest.json', import.meta.url), 'utf8')) as Manifest
    assert.doesNotThrow(() => encodeManifest(example))
  })
})

describe('version', () => {
  test('VERSION follows package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    assert.equal(VERSION, pkg.version)
  })
})
