import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  chatModelSetBody,
  chatDraftFor,
  createModelPanel,
  defaultSelectionForRow,
  isCurrentModelTestOwner,
  modelTestOwner,
  modelTargetFingerprint,
  sameDefaultSelection,
  selectionWithEffort,
  shouldBlockChatSwitch,
  validManualTarget,
} from '../client/src/product/model-panel.js'

test('unknown capability preserves existing effort when effort is not edited', () => {
  const baseline = {
    provider: 'provider-a',
    model: 'model-a',
    reasoningEffort: 'high',
  }
  assert.deepEqual(
    selectionWithEffort(baseline, null, 'high', { baselineSelection: baseline }),
    baseline,
  )
  assert.deepEqual(
    selectionWithEffort(baseline, { reasoning: null }, 'high', { baselineSelection: baseline }),
    baseline,
  )
})

test('explicit effort edits can clear or replace the prior value', () => {
  const baseline = {
    provider: 'provider-a',
    model: 'model-a',
    reasoningEffort: 'high',
  }
  assert.deepEqual(
    selectionWithEffort(baseline, { reasoning: null }, '', {
      baselineSelection: baseline,
      effortEdited: true,
    }),
    { provider: 'provider-a', model: 'model-a' },
  )
  assert.deepEqual(
    selectionWithEffort(baseline, { reasoning: null }, 'max', {
      baselineSelection: baseline,
      effortEdited: true,
    }),
    { provider: 'provider-a', model: 'model-a', reasoningEffort: 'max' },
  )
})

test('changing chat target loads that target snapshot and never carries the previous draft', () => {
  const info = {
    byChat: {
      chatA: { provider: 'provider-a', model: 'model-a', reasoningEffort: 'high' },
      chatB: { provider: 'provider-b', model: 'model-b' },
    },
  }
  const currentDraft = {
    chatId: 'chatA',
    baselineValue: 'provider-a::model-a',
    value: 'provider-c::model-c',
  }
  assert.notEqual(currentDraft.value, currentDraft.baselineValue)

  const target = chatDraftFor(info, 'chatB')
  assert.equal(target.chatId, 'chatB')
  assert.equal(target.baselineValue, 'provider-b::model-b')
  assert.equal(target.value, 'provider-b::model-b')
  assert.notEqual(target.value, currentDraft.value)
})

test('dirty chat switch is blocked and the eventual save body targets only the new chat', () => {
  const info = {
    byChat: {
      chatA: { provider: 'provider-a', model: 'model-a' },
      chatB: { provider: 'provider-b', model: 'model-b' },
    },
  }
  const currentDraft = {
    chatId: 'chatA',
    baselineValue: 'provider-a::model-a',
    value: 'provider-c::model-c',
  }
  assert.equal(shouldBlockChatSwitch(currentDraft, 'chatB'), true)
  assert.equal(shouldBlockChatSwitch(currentDraft, 'chatA'), false)

  const target = chatDraftFor(info, 'chatB')
  const body = chatModelSetBody(
    [{ chatId: 'chatA', kind: 'group' }, { chatId: 'chatB', kind: 'c2c' }],
    target.chatId,
    target.value,
  )
  assert.deepEqual(body, {
    chatId: 'chatB',
    kind: 'c2c',
    provider: 'provider-b',
    model: 'model-b',
  })
  assert.equal(body.provider === 'provider-c' || body.chatId === 'chatA', false)
})

test('test result identity contains provider, model, effort and catalog generation', () => {
  const target = { provider: 'provider-a', model: 'model-a' }
  assert.equal(
    modelTargetFingerprint(target, 'high', 123),
    'provider-a::model-a@high@123',
  )
  assert.notEqual(
    modelTargetFingerprint(target, 'high', 123),
    modelTargetFingerprint(target, 'low', 123),
  )
  assert.notEqual(
    modelTargetFingerprint(target, 'high', 123),
    modelTargetFingerprint(target, 'high', 124),
  )
})

test('manual model targets are bounded and validated', () => {
  assert.equal(validManualTarget('openrouter', 'vendor/model:latest'), true)
  assert.equal(validManualTarget('deepseek-official', '[满血]gemini-3.8-flash'), true)
  assert.equal(validManualTarget('供应商一', '模型[实验版]'), true)
  assert.equal(validManualTarget('', 'vendor/model'), false)
  assert.equal(validManualTarget('vendor with space', 'model'), false)
  assert.equal(validManualTarget('vendor', 'model with space'), false)
  assert.equal(validManualTarget('vendor', `model\u0000name`), false)
  assert.equal(validManualTarget('vendor', 'x'.repeat(257)), false)
})

test('model test ownership invalidates an older target request and keeps list-row targets independent', () => {
  const mainTarget = { provider: 'provider-a', model: 'model-a' }
  const rowTarget = { provider: 'provider-a', model: 'model-b' }
  const main = modelTestOwner(mainTarget, 'high', 100, 1)
  const row = modelTestOwner(rowTarget, 'low', 100, 2)

  assert.equal(isCurrentModelTestOwner(main, 1), true)
  assert.equal(isCurrentModelTestOwner(main, 2), false)
  assert.equal(isCurrentModelTestOwner(row, 2), true)
  assert.notEqual(row.fingerprint, main.fingerprint)
  assert.deepEqual(row.target, rowTarget)
})

test('model writes use resource revision methods instead of unversioned quick calls', () => {
  const source = readFileSync(
    new URL('../client/src/product/model-panel.js', import.meta.url),
    'utf8',
  )
  assert.match(source, /api\.models\.get\(/)
  assert.match(source, /api\.models\.setVersioned\(/)
  assert.match(source, /api\.models\.ping\(/)
  assert.doesNotMatch(source, /api\.quick\(['"]model\.(?:get|set|ping)['"]/)
})

test('row defaults retain only an applicable existing effort and keep Unicode identities', () => {
  const baseline = {
    provider: 'provider-a',
    model: 'model-a',
    reasoningEffort: 'high',
  }
  const unicode = {
    provider: '供应商一',
    model: '模型[实验版]',
    reasoning: { efforts: ['low', 'high'] },
  }
  assert.deepEqual(defaultSelectionForRow(unicode, {
    baselineSelection: baseline,
  }), {
    provider: '供应商一',
    model: '模型[实验版]',
  })
  assert.deepEqual(defaultSelectionForRow(baseline, {
    baselineSelection: baseline,
  }), baseline)
  assert.deepEqual(defaultSelectionForRow(baseline, {
    baselineSelection: baseline,
    draftSelectionValue: 'provider-a::model-a',
    draftEffort: '',
    draftEffortEdited: true,
  }), { provider: 'provider-a', model: 'model-a' })
  assert.equal(sameDefaultSelection(
    { provider: 'p', model: 'm', reasoningEffort: 'high' },
    { provider: 'p', model: 'm', reasoningEffort: 'high', ignored: true },
  ), true)
  assert.equal(sameDefaultSelection(
    { provider: 'p', model: 'm' },
    { provider: 'p', model: 'm', reasoningEffort: 'high' },
  ), false)
})

test('real React row action saves the clicked default with local feedback and preserves drafts', {
  concurrency: false,
}, async () => {
  const upstreamRequire = createRequire(
    new URL('../../deepseek-harness/package.json', import.meta.url),
  )
  const React = upstreamRequire(
    './node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
  )
  const { JSDOM } = upstreamRequire('jsdom')
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.Node = dom.window.Node
  globalThis.getComputedStyle = dom.window.getComputedStyle
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  })
  const {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
  } = upstreamRequire('@testing-library/react')

  const ok = (value) => ({ kind: 'ok', value })
  const unicodeRow = {
    provider: '供应商一',
    model: '模型[实验版]',
    name: '中文实验模型',
    reasoning: { efforts: ['low', 'high'] },
  }
  const secondRow = {
    provider: 'provider-a',
    model: 'model-b',
    name: 'Provider A / B',
    reasoning: { efforts: ['low'] },
  }

  function deferredResult() {
    let resolve
    const promise = new Promise((next) => {
      resolve = next
    })
    return { promise, resolve }
  }

  function createApi({
    revision = 'model-rev-1',
    savedDefault = {
      provider: 'provider-a',
      model: 'model-a',
      reasoningEffort: 'high',
    },
    setVersioned,
    getModelResult = null,
  } = {}) {
    const state = {
      revision,
      savedDefault: { ...savedDefault },
      getCalls: 0,
      listCalls: 0,
      writes: [],
      pingCalls: 0,
    }
    const info = () => ({
      revision: state.revision,
      defaultSel: state.savedDefault,
      effective: state.savedDefault,
      byKindAll: { c2c: null, group: null },
      byChat: {},
      effort: 'medium',
    })
    return {
      state,
      api: {
        get: async (path) => {
          assert.equal(path, '/chats')
          return ok({ chats: [] })
        },
        models: {
          get: async () => {
            state.getCalls += 1
            if (getModelResult) {
              return getModelResult({
                call: state.getCalls,
                state,
                info,
              })
            }
            return ok(info())
          },
          list: async () => {
            state.listCalls += 1
            return ok({
              list: [
                {
                  provider: 'provider-a',
                  model: 'model-a',
                  name: 'Provider A / A',
                  reasoning: { efforts: ['low', 'high'] },
                },
                secondRow,
                unicodeRow,
              ],
              at: 100,
            })
          },
          setVersioned: async (body, readRevision, options) => {
            state.writes.push({ body, readRevision, options })
            return setVersioned({
              body,
              readRevision,
              options,
              state,
              info,
            })
          },
          ping: async () => {
            state.pingCalls += 1
            throw new Error('row default save must not call model ping')
          },
        },
      },
    }
  }

  const requestScope = {
    capture: () => ({
      signal: undefined,
      isCurrent: () => true,
      complete() {},
    }),
    cancel() {},
  }

  function renderPanel(api, scope = requestScope) {
    const panels = createModelPanel(React)
    return render(React.createElement(panels.ModelSelectionPanel, {
      api,
      requestScope: scope,
      services: {
        desktopStatus: {
          async refresh() {
            return ok({ refreshed: true })
          },
        },
      },
    }))
  }

  async function rowFor(text) {
    const title = await screen.findByText(text)
    return title.closest('.rpp-list-row')
  }

  try {
    const pendingWrite = deferredResult()
    const success = createApi({
      setVersioned: async ({ body, readRevision, state }) => {
        assert.deepEqual(body, {
          default: { provider: '供应商一', model: '模型[实验版]' },
        })
        assert.equal(readRevision, 'model-rev-1')
        return pendingWrite.promise.then(() => {
          state.revision = 'model-rev-2'
          state.savedDefault = { ...body.default }
          return ok({ ok: true, revision: 'model-rev-2' })
        })
      },
    })
    let rendered = renderPanel(success.api)
    assert.deepEqual(
      [...document.querySelectorAll('.rpp-section .rpp-section-index')]
        .map((node) => node.textContent.trim()),
      ['01', '02', '03', '04', '05'],
    )
    assert.deepEqual(
      [...document.querySelectorAll('.rpp-section .rpp-section-title')]
        .map((node) => node.textContent.trim()),
      [
        '当前生效值',
        '默认模型与思考强度',
        '用途模型',
        '会话例外',
        '可用模型与测试',
      ],
    )
    const globalEffort = await screen.findByLabelText(/全局思考强度/)
    await waitFor(() => assert.equal(globalEffort.value, 'medium'))
    fireEvent.change(globalEffort, { target: { value: '' } })
    const kindSelect = screen.getByLabelText(/私聊模型/)
    await waitFor(() => {
      assert.ok([...kindSelect.options].some((option) => option.value === 'provider-a::model-b'))
    })
    fireEvent.change(kindSelect, {
      target: { value: 'provider-a::model-b' },
    })
    const getCallsBeforeSave = success.state.getCalls
    const search = screen.getByRole('searchbox', { name: '搜索模型' })
    fireEvent.change(search, { target: { value: '不存在的模型名称' } })
    assert.ok(screen.getByText('没有匹配的模型'))
    fireEvent.change(search, { target: { value: '中文实验模型' } })
    assert.equal(success.state.writes.length, 0)
    assert.equal(success.state.pingCalls, 0)
    assert.equal(success.state.getCalls, getCallsBeforeSave)
    assert.equal(kindSelect.value, 'provider-a::model-b')
    fireEvent.keyDown(search, { key: 'Escape' })
    assert.equal(search.value, '')
    let unicodeTargetRow = await rowFor('中文实验模型')
    assert.ok(unicodeTargetRow)
    const saveButton = within(unicodeTargetRow).getByRole('button', { name: '选作默认' })
    fireEvent.click(saveButton)
    await waitFor(() => assert.equal(success.state.writes.length, 1))
    assert.equal(within(unicodeTargetRow).getByRole('button', { name: '正在保存默认' }).disabled, true)
    assert.equal(screen.getByLabelText(/默认模型/).disabled, true)
    assert.equal(success.state.pingCalls, 0)
    await act(async () => {
      pendingWrite.resolve()
      await pendingWrite.promise
    })
    await waitFor(() => {
      assert.ok(within(unicodeTargetRow).getByText('已保存为 Roost 默认'))
      assert.match(
        within(unicodeTargetRow).getByText(/已保存目标：供应商一::模型\[实验版\]/).textContent,
        /供应商一::模型\[实验版\]/,
      )
    })
    assert.ok(success.state.getCalls > getCallsBeforeSave)
    assert.equal(screen.getByLabelText(/全局思考强度/).value, '')
    assert.equal(screen.getByLabelText(/私聊模型/).value, 'provider-a::model-b')
    rendered.unmount()
    cleanup()

    const readbackUnavailable = createApi({
      getModelResult: ({ call, info }) => call === 1
        ? ok(info())
        : {
            kind: 'unavailable',
            message: '读回暂时失败',
            retryable: true,
          },
      setVersioned: async ({ state }) => ok({ ok: true, revision: state.revision }),
    })
    rendered = renderPanel(readbackUnavailable.api)
    unicodeTargetRow = await rowFor('中文实验模型')
    fireEvent.click(within(unicodeTargetRow).getByRole('button', { name: '选作默认' }))
    await waitFor(() => {
      assert.ok(within(unicodeTargetRow).getByText('已提交；读回待确认'))
      assert.match(
        within(unicodeTargetRow).getByText(/当前默认仍待确认/).textContent,
        /不会自动重复提交/,
      )
    })
    assert.equal(within(unicodeTargetRow).queryByText('已保存为 Roost 默认'), null)
    assert.equal(readbackUnavailable.state.writes.length, 1)
    assert.equal(readbackUnavailable.state.getCalls, 2)
    rendered.unmount()
    cleanup()

    const readbackChanged = createApi({
      getModelResult: ({ call, info }) => call === 1
        ? ok(info())
        : ok({
            ...info(),
            defaultSel: { provider: 'provider-c', model: 'model-c' },
            effective: { provider: 'provider-c', model: 'model-c' },
          }),
      setVersioned: async ({ state }) => ok({ ok: true, revision: state.revision }),
    })
    rendered = renderPanel(readbackChanged.api)
    unicodeTargetRow = await rowFor('中文实验模型')
    fireEvent.click(within(unicodeTargetRow).getByRole('button', { name: '选作默认' }))
    await waitFor(() => {
      assert.ok(within(unicodeTargetRow).getByText('已提交；当前默认已变更'))
      assert.match(
        within(unicodeTargetRow).getByText(/读回当前默认为 provider-c::model-c/).textContent,
        /当前默认为 provider-c::model-c/,
      )
    })
    assert.equal(within(unicodeTargetRow).queryByText('已保存为 Roost 默认'), null)
    assert.equal(readbackChanged.state.writes.length, 1)
    assert.equal(readbackChanged.state.getCalls, 2)
    rendered.unmount()
    cleanup()

    const conflict = createApi({
      setVersioned: async ({ body, readRevision }) => {
        assert.deepEqual(body, {
          default: { provider: '供应商一', model: '模型[实验版]' },
        })
        assert.equal(readRevision, 'model-rev-1')
        return {
          kind: 'conflict',
          message: '设置已在别处更新',
          currentRevision: 'model-rev-2',
          current: { defaultSel: { provider: 'provider-c', model: 'model-c' } },
          httpStatus: 409,
        }
      },
    })
    rendered = renderPanel(conflict.api)
    const defaultSelect = await screen.findByLabelText(/默认模型/)
    await waitFor(() => assert.match(defaultSelect.value, /provider-a::model-a/))
    fireEvent.change(defaultSelect, { target: { value: 'provider-a::model-b' } })
    fireEvent.change(screen.getByLabelText(/全局思考强度/), {
      target: { value: 'max' },
    })
    const getCallsBeforeConflict = conflict.state.getCalls
    unicodeTargetRow = await rowFor('中文实验模型')
    fireEvent.click(within(unicodeTargetRow).getByRole('button', { name: '选作默认' }))
    assert.ok(within(unicodeTargetRow).getByText('需要确认替换草稿'))
    assert.equal(conflict.state.writes.length, 0)
    fireEvent.click(within(unicodeTargetRow).getByRole('button', {
      name: '确认替换并保存',
    }))
    await waitFor(() => {
      assert.ok(within(unicodeTargetRow).getByText('保存冲突'))
      assert.match(
        within(unicodeTargetRow).getByText(/这个模型没有设为默认/).textContent,
        /这个模型没有设为默认/,
      )
    })
    assert.equal(screen.getByLabelText(/默认模型/).value, 'provider-a::model-b')
    assert.equal(screen.getByLabelText(/全局思考强度/).value, 'max')
    assert.equal(conflict.state.getCalls, getCallsBeforeConflict)
    rendered.unmount()
    cleanup()

    const sameTarget = createApi({
      setVersioned: async ({ body, state }) => {
        assert.deepEqual(body, {
          default: {
            provider: 'provider-a',
            model: 'model-a',
            reasoningEffort: 'high',
          },
        })
        return ok({ ok: true, revision: state.revision })
      },
    })
    rendered = renderPanel(sameTarget.api)
    const sameRow = await rowFor('Provider A / A')
    fireEvent.click(within(sameRow).getByRole('button', { name: '选作默认' }))
    await waitFor(() => {
      assert.equal(sameTarget.state.writes.length, 1)
      assert.ok(within(sameRow).getByText('已保存为 Roost 默认'))
    })
    assert.equal(sameTarget.state.pingCalls, 0)
    rendered.unmount()
    cleanup()

    const missingReadbackRevision = createApi({
      setVersioned: async ({ body, state }) => {
        state.savedDefault = { ...body.default }
        state.revision = ''
        return ok({ ok: true, revision: '' })
      },
    })
    rendered = renderPanel(missingReadbackRevision.api)
    const missingRevisionRow = await rowFor('中文实验模型')
    fireEvent.click(within(missingRevisionRow).getByRole('button', { name: '选作默认' }))
    await waitFor(() => {
      assert.ok(within(missingRevisionRow).getByText('已提交；读回待确认'))
      assert.equal(screen.queryByText('写入已提交，当前默认已变更'), null)
      assert.equal(
        within(missingRevisionRow).queryByText('已提交；当前默认已变更'),
        null,
      )
      assert.equal(within(missingRevisionRow).queryByText('已保存为 Roost 默认'), null)
    })
    assert.equal(missingReadbackRevision.state.writes.length, 1)
    rendered.unmount()
    cleanup()

    const partialTarget = {
      provider: 'zz',
      model: '[满血]gemini-3.8-flash',
      name: '[满血]gemini-3.8-flash',
      reasoning: null,
    }
    let partialGetCalls = 0
    let partialRevision = 'model-rev-retry'
    let partialDefault = { provider: 'provider-a', model: 'model-a' }
    const partialWrites = []
    const partialApi = {
      get: async (path) => {
        assert.equal(path, '/chats')
        return ok({ chats: [] })
      },
      models: {
        get: async () => {
          partialGetCalls += 1
          if (partialGetCalls === 1) {
            return {
              kind: 'unavailable',
              message: '模型设置读取失败：IPC 连接中断',
              retryable: true,
            }
          }
          return ok({
            revision: partialRevision,
            defaultSel: partialDefault,
            byKindAll: { c2c: null, group: null },
            byChat: {},
            effort: '',
          })
        },
        list: async () => ok({ list: [partialTarget], at: 100 }),
        setVersioned: async (body, readRevision) => {
          partialWrites.push({ body, readRevision })
          partialDefault = body.default
          partialRevision = 'model-rev-after-write'
          return ok({ ok: true, revision: partialRevision })
        },
        ping: async () => {
          throw new Error('row default save must not call model ping')
        },
      },
    }

    rendered = renderPanel(partialApi)
    let partialRow = await rowFor(partialTarget.name)
    assert.ok(partialRow)
    await screen.findByText(/模型设置读取失败：IPC 连接中断/)
    assert.equal(
      within(partialRow).getByRole('button', { name: '选作默认' }).disabled,
      true,
    )
    assert.equal(partialWrites.length, 0)
    fireEvent.click(screen.getByRole('button', { name: '重新读取模型设置' }))
    await waitFor(() => {
      assert.equal(partialGetCalls, 2)
      assert.equal(screen.queryByText(/模型设置读取失败：IPC 连接中断/), null)
    })
    partialRow = await rowFor(partialTarget.name)
    fireEvent.click(within(partialRow).getByRole('button', { name: '选作默认' }))
    await waitFor(() => {
      assert.equal(partialWrites.length, 1)
      assert.ok(within(partialRow).getByText('已保存为 Roost 默认'))
    })
    assert.equal(partialWrites[0].readRevision, 'model-rev-retry')
    assert.deepEqual(partialWrites[0].body, {
      default: {
        provider: partialTarget.provider,
        model: partialTarget.model,
      },
    })
    const rowFeedback = partialRow.querySelector('[data-model-row-feedback="default"]')
    assert.ok(rowFeedback)
    assert.match(rowFeedback.getAttribute('style'), /flex:\s*1 0 100%/)
    assert.ok(rowFeedback.querySelector('.rpp-notice'))
    assert.equal(
      partialRow.querySelector('.rpp-list-row-title').closest('[data-model-row-feedback]'),
      null,
    )
    const rowActions = partialRow.querySelector('[data-model-row-actions]')
    assert.ok(rowActions.querySelector('button'))
    assert.equal(rowActions.style.maxWidth, '100%')
    assert.equal(rowActions.style.minWidth, '0px')
    rendered.unmount()
    cleanup()

    let refreshCalls = 0
    const blockedWrites = []
    const baseline = {
      provider: 'provider-a',
      model: 'model-a',
      reasoningEffort: 'high',
    }
    const blockedApi = {
      get: async (path) => {
        assert.equal(path, '/chats')
        return ok({
          chats: [{ chatId: 'chatA', title: '会话 A', kind: 'c2c' }],
        })
      },
      models: {
        get: async () => {
          refreshCalls += 1
          if (refreshCalls === 2) {
            return {
              kind: 'unavailable',
              message: '模型设置刷新失败：服务暂时不可用',
              retryable: true,
            }
          }
          return ok({
            revision: `model-rev-${refreshCalls}`,
            defaultSel: baseline,
            effective: baseline,
            byKindAll: { c2c: null, group: null },
            byChat: {
              chatA: { provider: 'provider-a', model: 'model-a' },
            },
            effort: 'medium',
          })
        },
        list: async () => ok({ list: [partialTarget], at: 100 }),
        setVersioned: async (body, readRevision) => {
          blockedWrites.push({ body, readRevision })
          return ok({ ok: true, revision: 'model-rev-write' })
        },
        ping: async () => {
          throw new Error('draft checks must not call model ping')
        },
      },
    }

    rendered = renderPanel(blockedApi)
    const blockedDefault = await screen.findByLabelText(/默认模型/)
    await waitFor(() => assert.match(blockedDefault.value, /provider-a::model-a/))
    fireEvent.change(blockedDefault, {
      target: { value: 'zz::[满血]gemini-3.8-flash' },
    })
    fireEvent.change(screen.getByLabelText(/全局思考强度/), {
      target: { value: 'max' },
    })
    fireEvent.change(screen.getByLabelText(/私聊模型/), {
      target: { value: 'zz::[满血]gemini-3.8-flash' },
    })
    fireEvent.change(screen.getByLabelText(/^会话$/), {
      target: { value: 'chatA' },
    })
    fireEvent.change(screen.getByLabelText(/该会话模型/), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: '重新读取' }))
    await screen.findByText(/模型设置刷新失败：服务暂时不可用/)
    assert.equal(screen.getByRole('button', {
      name: '保存默认模型与思考强度',
    }).disabled, true)
    assert.equal(screen.getByRole('button', {
      name: '保存全局思考强度',
    }).disabled, true)
    assert.equal(screen.getByRole('button', {
      name: '保存用途模型',
    }).disabled, true)
    assert.equal(screen.getByRole('button', {
      name: '恢复会话继承',
    }).disabled, true)
    assert.equal(blockedWrites.length, 0)
    assert.match(blockedDefault.value, /\[满血\]gemini-3\.8-flash/)
    assert.equal(screen.getByLabelText(/全局思考强度/).value, 'max')
    assert.match(screen.getByLabelText(/私聊模型/).value, /\[满血\]gemini-3\.8-flash/)
    assert.equal(screen.getByLabelText(/^会话$/).value, 'chatA')
    assert.equal(screen.getByLabelText(/该会话模型/).value, '')
    rendered.unmount()
    cleanup()

    const timeoutTokens = []
    const timeoutScope = {
      capture() {
        const token = {
          signal: undefined,
          timedOut: false,
          cancelReason: '',
          isCurrent() {
            return !this.timedOut && !this.cancelReason
          },
          complete() {},
        }
        timeoutTokens.push(token)
        return token
      },
      cancel() {},
    }
    let timeoutGetCalls = 0
    const timeoutApi = {
      get: async (path) => {
        assert.equal(path, '/chats')
        return ok({ chats: [] })
      },
      models: {
        get: async () => {
          timeoutGetCalls += 1
          if (timeoutGetCalls === 1) {
            timeoutTokens[0].timedOut = true
            timeoutTokens[0].cancelReason = 'timeout'
            return {
              kind: 'cancelled',
              reason: 'cancelled',
            }
          }
          return ok({
            revision: 'model-rev-after-timeout',
            defaultSel: { provider: 'provider-a', model: 'model-a' },
            byKindAll: { c2c: null, group: null },
            byChat: {},
            effort: '',
          })
        },
        list: async () => ok({ list: [partialTarget], at: 100 }),
        setVersioned: async () => ok({
          ok: true,
          revision: 'model-rev-after-timeout-write',
        }),
      },
    }

    rendered = renderPanel(timeoutApi, timeoutScope)
    await screen.findByText('模型设置读取超时')
    assert.ok((await screen.findAllByText('读取模型目录超时，请重新读取。')).length >= 1)
    assert.equal(screen.queryByText('正在读取模型目录'), null)
    fireEvent.click(screen.getByRole('button', { name: '重新读取模型设置' }))
    await waitFor(() => {
      assert.equal(timeoutGetCalls, 2)
      assert.equal(screen.queryByText('模型设置读取超时'), null)
    })
    const timeoutRow = await rowFor(partialTarget.name)
    assert.equal(
      within(timeoutRow).getByRole('button', { name: '选作默认' }).disabled,
      false,
    )
    rendered.unmount()
  } finally {
    cleanup()
  }
})
