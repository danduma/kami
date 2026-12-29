import test from 'node:test'
import assert from 'node:assert/strict'
import { modelName, namedModels } from '../src/settings/modelName.ts'

test('models read as people call them, and an unknown id stays as it is', () => {
  for (const [id, name] of [
    ['gpt-6.3-astra', 'Astra 6.3'], ['gpt-6.1-sol', 'Sol 6.1'], ['gpt-6-astra', 'Astra 6'], ['GPT-6.1-Terra', 'Terra 6.1'], ['openai/gpt-6.2-sol', 'Sol 6.2'],
    ['gpt-5', 'GPT-5'], ['gpt-5-mini', 'GPT-5 Mini'], ['gpt-5.3-codex', 'GPT-5.3 Codex'], ['gpt-4o', 'GPT-4o'],
    ['claude-opus-5-6', 'Opus 5.6'], ['claude-haiku-4-5-20251001', 'Haiku 4.5'], ['claude-3-5-sonnet-20241022', 'Sonnet 3.5'], ['claude-fable-5', 'Fable 5'],
    ['gemini-4-neon', 'Gemini 4 Neon'], ['Opus 5.6', 'Opus 5.6'], ['qwen3:32b', 'qwen3:32b'], ['gpt-oss-120b', 'gpt-oss-120b'], ['large-model', 'large-model'], ['', ''],
  ]) assert.equal(modelName(id), name)
})

test('two versions that would read the same keep their ids', () => {
  assert.deepEqual(namedModels([{ id: 'gpt-5-2025-08-07' }, { id: 'gpt-5' }, { id: 'x', name: 'gpt-6.1-sol' }]).map(model => model.name), ['gpt-5-2025-08-07', 'gpt-5', 'Sol 6.1'])
})
