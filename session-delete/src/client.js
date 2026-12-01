window.__ModuleLoader__.load({
  id: 'dsh-plugin-session-delete',
  factory(require) {
    const { createElement: h, useEffect, useState } = require('react')
    const endpoint = '/api/dsh-plugin-session-delete'
    const valid = id => typeof id === 'string'
      && /^(?:session-)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
    const key = id => valid(id) ? id.replace(/^session-/i, '').toLowerCase() : null
    const labels = { move: '移入回收站', restore: '恢复', purge: '彻底删除', 'direct-delete': '直接彻底删除', clear: '清空回收站' }
    const permanent = action => ['purge', 'direct-delete', 'clear'].includes(action)
    const icons = {
      trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
      remove: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM9 9l6 6m0-6-6 6',
      list: 'M5 4h14v16H5zM8 8h8m-8 4h8m-8 4h5',
    }
    const styles = `
      .sd-manager,.sd-dialog{color:var(--dsw-alias-label-primary);line-height:1.5}
      .sd-manager{display:grid;gap:16px;min-width:0}
      .sd-manager :is(h2,h3,p,ul),.sd-dialog :is(h2,p,ul){margin:0}
      .sd-title{font-size:var(--dsw-font-m-18-font-size);font-weight:600}
      .sd-subtle{color:var(--dsw-alias-label-secondary)}
      .sd-stack{display:grid;gap:4px;min-width:0}
      .sd-views,.sd-actions,.sd-select,.sd-dialog-footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .sd-actions{justify-content:flex-end}
      .sd-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:32px;padding:4px 8px;
        border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:transparent;
        color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;transition:background-color 160ms,opacity 160ms}
      .sd-btn:not(:disabled):hover,.sd-views [aria-pressed=true]{background:var(--dsw-alias-bg-layer-2)}
      .sd-views [aria-pressed=true]{border-color:var(--dsw-alias-border-selected)}
      .sd-btn:disabled{opacity:.5;cursor:not-allowed}
      .sd-btn:focus-visible,.sd-check:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:2px}
      .sd-danger{color:var(--dsw-alias-state-error-primary)}
      .sd-actions .sd-danger-divider{margin-inline-start:8px}
      .sd-icon-btn{min-width:32px;border-color:transparent}
      .sd-menu-btn{display:flex;width:100%;justify-content:flex-start;border-color:transparent}
      .sd-list{isolation:isolate;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md)}
      .sd-bar,.sd-row{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;padding:8px 12px}
      .sd-bar{position:sticky;top:0;z-index:1;border-radius:var(--dsw-radius-md) var(--dsw-radius-md) 0 0;
        background:var(--dsw-alias-bg-layer-1);border-bottom:1px solid var(--dsw-alias-border-l2)}
      .sd-check{inline-size:16px;block-size:16px;margin:0;flex:none;accent-color:var(--dsw-alias-brand-primary)}
      .sd-rows{list-style:none;padding:0}
      .sd-row{transition:background-color 160ms}
      .sd-row+.sd-row{border-top:1px solid var(--dsw-alias-border-l2)}
      .sd-row:last-child{border-radius:0 0 var(--dsw-radius-md) var(--dsw-radius-md)}
      .sd-row:hover,.sd-row[data-selected=true]{background:var(--dsw-alias-bg-layer-2)}
      .sd-row-main{display:flex;align-items:center;gap:8px;flex:1 1 224px;min-width:0}
      .sd-row .sd-actions{margin-inline-start:auto}
      .sd-name,.sd-meta,.sd-failures,.sd-dialog-summary{overflow-wrap:anywhere}
      .sd-meta{display:flex;align-items:center;gap:4px 12px;flex-wrap:wrap;font-size:var(--dsw-font-s-14-font-size)}
      .sd-running{color:var(--dsw-alias-state-success-primary)}
      .sd-empty{display:flex;justify-content:center;align-items:center;gap:8px;padding:32px 12px;color:var(--dsw-alias-label-secondary)}
      .sd-failures{padding-inline-start:24px}
      .sd-dialog{box-sizing:border-box;width:480px;max-width:calc(100% - 32px);max-height:calc(100% - 32px);
        padding:24px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);
        background:var(--dsw-alias-bg-layer-1);font-family:var(--dsw-font-family)}
      .sd-dialog::backdrop{background:var(--dsw-alias-bg-overlay)}
      .sd-dialog form{display:grid;gap:16px}
      .sd-dialog-summary{display:grid;gap:4px;padding:8px 12px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}
      .sd-dialog-summary ul{padding-inline-start:20px;max-height:160px;overflow:auto}
      .sd-dialog-footer{justify-content:space-between;padding-top:16px;border-top:1px solid var(--dsw-alias-border-l2)}
      .sd-dialog-footer .sd-confirm{margin-inline-start:auto}
      @media(prefers-reduced-motion:reduce){.sd-btn,.sd-row{transition:none}}
    `

    async function request(action, args) {
      const init = { credentials: 'same-origin', redirect: 'error', cache: 'no-store' }
      if (action) Object.assign(init, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dsh-session-trash': '1' },
        body: JSON.stringify({ action, ...args }),
      })
      const response = await fetch(endpoint, init)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `请求失败（HTTP ${response.status}）`)
      return data
    }

    function element(tag, text, className) {
      const node = document.createElement(tag)
      if (text) node.textContent = text
      if (className) node.className = className
      return node
    }

    function icon(name) {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: icons[name] }))
    }

    let dialogCount = 0
    function showDialog({ title, message, label, rows = [], acknowledge = false, allTitles = false, notice = false }) {
      return new Promise(resolve => {
        const dialog = element('dialog', null, 'sd-dialog')
        dialog.dataset.dshSessionTrash = 'dialog'
        const form = element('form')
        form.method = 'dialog'
        const heading = element('h2', title, 'sd-title')
        const body = element('p', message, 'sd-subtle')
        const prefix = `sd-dialog-${++dialogCount}`
        heading.id = `${prefix}-title`
        body.id = `${prefix}-description`
        dialog.setAttribute('aria-labelledby', heading.id)
        dialog.setAttribute('aria-describedby', body.id)
        const intro = element('div', null, 'sd-stack')
        intro.append(heading, body)
        form.append(intro)

        if (rows.length) {
          const summary = element('div', null, 'sd-dialog-summary')
          if (rows.length === 1) summary.append(element('strong', rows[0].title))
          else {
            summary.append(element('strong', `${rows.length} 个会话`))
            const list = element('ul')
            const listed = allTitles ? rows : rows.slice(0, 5)
            for (const row of listed) list.append(element('li', row.title))
            if (allTitles && rows.length > 5) {
              list.tabIndex = 0
              list.setAttribute('aria-label', '所选会话标题')
            }
            summary.append(list)
            if (listed.length < rows.length) summary.append(element('p', `另有 ${rows.length - listed.length} 个`, 'sd-subtle'))
          }
          form.append(summary)
        }

        const footer = element('div', null, 'sd-dialog-footer')
        const confirm = element('button', label, `sd-btn sd-confirm${notice ? '' : ' sd-danger'}`)
        confirm.value = 'confirm'
        if (acknowledge) {
          const check = element('input', null, 'sd-check')
          check.type = 'checkbox'
          const checkLabel = element('label', '我已了解后果', 'sd-select')
          checkLabel.prepend(check)
          const reason = element('p', '勾选后才能确认。', 'sd-subtle')
          reason.id = `${prefix}-reason`
          check.setAttribute('aria-describedby', reason.id)
          confirm.setAttribute('aria-describedby', reason.id)
          confirm.disabled = true
          check.addEventListener('change', () => { confirm.disabled = !check.checked })
          form.addEventListener('submit', event => {
            if (event.submitter?.value === 'confirm' && !check.checked) event.preventDefault()
          })
          const checkGroup = element('div', null, 'sd-stack')
          checkGroup.append(checkLabel, reason)
          form.append(checkGroup)
        }
        if (!notice) {
          const cancel = element('button', '取消', 'sd-btn')
          cancel.value = 'cancel'
          cancel.autofocus = true
          footer.append(cancel)
        }
        footer.append(confirm)
        form.append(footer)
        dialog.append(form)
        dialog.addEventListener('close', () => {
          dialog.remove()
          resolve(dialog.returnValue === 'confirm')
        }, { once: true })
        document.body.append(dialog)
        dialog.showModal()
      })
    }

    function confirmAction(action, rows) {
      const active = action === 'move' || action === 'direct-delete'
      const running = rows.some(row => row.running)
      const consequence = action === 'direct-delete' ? '不进回收站、不可恢复。'
        : action === 'move' ? '可在「设置 → 会话管理 → 回收站」恢复。' : '删除后不可恢复。'
      const stop = active ? (running ? '有会话正在运行，确认后将先停止。' : '如有运行中的会话，将先停止。') : ''
      return showDialog({ title: `${labels[action]}？`, message: `${consequence}${stop}`, label: labels[action], rows,
        acknowledge: permanent(action), allTitles: action === 'direct-delete' })
    }

    function dateText(value) {
      const date = new Date(value)
      return value != null && Number.isFinite(date.getTime()) ? date.toLocaleString() : '未知'
    }

    function sizeText(bytes) {
      if (bytes == null) return '大小未知'
      if (bytes < 1024) return `${bytes.toLocaleString()} 字节`
      const exponent = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)))
      return `${(bytes / 1024 ** exponent).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${['', 'KB', 'MB', 'GB'][exponent]}`
    }

    function apply(ctx) {
      let menus
      let disposed = false
      let choosing = false
      const report = (text, success) => {
        if (disposed) return
        if (menus?.notify) menus.notify(text, success)
        else void showDialog({ title: '会话管理', message: text, label: '知道了', notice: true })
      }
      const sessionSnapshot = () => ctx.get('sessions')?.list?.getSnapshot?.()

      function refreshSessions() {
        const sessions = ctx.get('sessions')
        return typeof sessions?.refresh === 'function' ? sessions.refresh() : sessions?.refreshList?.()
      }

      function isCurrent(id) {
        const current = sessionSnapshot()?.current
        const selected = document.querySelector('[data-row-key^="session:"][aria-selected="true"]')
          ?.getAttribute('data-row-key')?.slice(8)
        return valid(id) && (key(current) === key(id) || key(selected) === key(id))
      }

      async function sidebarAction(action, sessionId, displayTitle, header = false) {
        if (!valid(sessionId) || choosing || disposed) return
        choosing = true
        try {
          const info = await request('inspect', { sessionId })
          if (disposed) return
          const title = info.title || displayTitle || sessionSnapshot()?.byId?.[sessionId]?.title || sessionId
          const accepted = await confirmAction(action, [{ title, running: info.running }])
          if (!accepted || disposed) return
          const current = header || isCurrent(sessionId)
          await request(action, { sessionId, title, confirmed: action === 'move', acknowledged: permanent(action) })
          const outcome = action === 'move' ? '已移入回收站。' : '已彻底删除。'
          try {
            await refreshSessions()
          } catch {
            report(`会话${outcome}列表刷新失败，请重新打开 DSH 页面。`, true)
            return
          }
          report(current ? `当前会话${outcome}请切换到其他会话或新建会话。` : `会话${outcome}`, true)
        } catch (error) {
          report(error.message, false)
        } finally {
          choosing = false
        }
      }

      function installFallback() {
        const selector = '[class*="sessionRow"][class*="menuOpen"]'
        const itemSelector = '[data-dsh-session-trash="menu"]'
        const update = () => {
          const row = document.querySelector(selector)
          const menu = row?.querySelector('[role="menu"]') ??
            (row && document.querySelectorAll('[role="menu"]').length === 1 ? document.querySelector('[role="menu"]') : null)
          if (!menu) return
          const title = row.querySelector('[class*="title"]')?.textContent?.trim()
          let id = row.getAttribute('data-session-id') ?? row.getAttribute('data-row-key')?.replace(/^session:/, '')
          if (id == null && title) {
            const matches = Object.entries(sessionSnapshot()?.byId ?? {}).filter(([, item]) => item.title?.trim() === title)
            if (matches.length === 1) id = matches[0][0]
          }
          const existing = [...menu.querySelectorAll(itemSelector)]
          if (existing.length === 2 && existing.every(node => node.dataset.sessionId === id)) return
          existing.forEach(node => node.remove())
          if (!valid(id)) return
          for (const [action, label] of [['move', '删除会话'], ['direct-delete', '彻底删除…']]) {
            const item = element('button', label, 'sd-btn sd-danger sd-menu-btn')
            item.type = 'button'
            item.setAttribute('role', 'menuitem')
            item.dataset.dshSessionTrash = 'menu'
            item.dataset.sessionId = id
            item.addEventListener('click', event => {
              event.stopPropagation()
              if (document.querySelector(selector) === row) void sidebarAction(action, id, title)
            })
            menu.append(item)
          }
        }
        const observer = new MutationObserver(update)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
        update()
        return () => {
          observer.disconnect()
          document.querySelectorAll(itemSelector).forEach(node => node.remove())
        }
      }

      const headerAction = (action, label, glyph) => ({ sessionId }) => valid(sessionId) ? h('button', {
        type: 'button', className: 'sd-btn sd-danger sd-icon-btn', title: label, 'aria-label': label,
        onClick: () => { void sidebarAction(action, sessionId, undefined, true) },
      }, icon(glyph)) : null

      function Management() {
        const [view, setView] = useState('all')
        const [rows, setRows] = useState(null)
        const [selected, setSelected] = useState([])
        const [loading, setLoading] = useState(true)
        const [busy, setBusy] = useState(false)
        const [loadError, setLoadError] = useState('')
        const [result, setResult] = useState(null)
        const inTrash = view === 'trash'
        const visible = rows ?? []
        const selectable = visible.filter(row => inTrash || row.manageable)
        const selectedIds = new Set(selected)
        const picked = selectable.filter(row => selectedIds.has(row.sessionId))
        const allPicked = selectable.length > 0 && picked.length === selectable.length
        const locked = busy || loading || !!loadError

        async function load() {
          const { items } = await request(inTrash ? undefined : 'list-sessions')
          const titles = sessionSnapshot()?.byId
          return inTrash ? items : items.map(row => row.title === row.sessionId
            ? { ...row, title: titles?.[row.sessionId]?.title || row.title } : row)
        }

        useEffect(() => {
          let canceled = false
          load().then(items => { if (!canceled) setRows(items) })
            .catch(error => { if (!canceled) setLoadError(error.message) })
            .finally(() => { if (!canceled) setLoading(false) })
          return () => { canceled = true }
        }, [view])

        function switchView(target) {
          if (target === view || loading || busy) return
          setRows(null)
          setSelected([])
          setResult(null)
          setLoadError('')
          setLoading(true)
          setView(target)
        }

        async function reload() {
          setLoading(true)
          setLoadError('')
          try {
            setRows(await load())
          } catch (error) {
            setLoadError(error.message)
          } finally {
            setLoading(false)
          }
        }

        async function act(action, targets, batch) {
          if (locked || choosing || disposed || !targets.length) return
          choosing = true
          setBusy(true)
          try {
            if (action !== 'restore' && !(await confirmAction(action, targets))) return
            if (disposed) return
            setResult(null)
            const current = targets.find(row => isCurrent(row.sessionId))
            const operation = action === 'clear' ? 'purge' : action
            const options = { confirmed: operation === 'move', acknowledged: permanent(operation) }
            const sessionIds = targets.map(row => row.sessionId)
            let outcome
            try {
              outcome = batch ? await request('batch', { operation, sessionIds, ...options })
                : await request(operation, { sessionId: sessionIds[0], title: targets[0].title, ...options })
                  .then(() => ({ succeeded: sessionIds, failed: [] }))
            } catch (error) {
              setResult({ summary: `未能确认操作结果：${error.message}`, failed: [] })
              await reload()
              return
            }
            const { succeeded, failed } = outcome
            const titles = new Map(targets.map(row => [row.sessionId, row.title]))
            const completed = new Set(succeeded)
            setSelected(previous => previous.filter(id => !completed.has(id)))
            const removedCurrent = !inTrash && current && completed.has(current.sessionId)
            let summary = `成功 ${succeeded.length} 个，失败 ${failed.length} 个。`
            if (removedCurrent) summary += '当前会话已删除，请切换到其他会话或新建会话。'
            if (!inTrash || action === 'restore' || action === 'move') {
              try {
                await refreshSessions()
              } catch {
                summary += '侧栏刷新失败，请重新打开 DSH 页面。'
              }
            }
            setResult({ summary, failed: failed.map(row => ({ ...row, title: titles.get(row.sessionId) })) })
            await reload()
          } finally {
            choosing = false
            setBusy(false)
          }
        }

        const button = (action, targets, { batch = false, label = labels[action], separate = false } = {}) => h('button', {
          key: action, type: 'button', disabled: locked || !targets.length,
          className: `sd-btn${permanent(action) ? ' sd-danger' : ''}${separate ? ' sd-danger-divider' : ''}`,
          onClick: () => { void act(action, targets, batch) },
        }, label)

        const views = [['all', '全部会话'], ['trash', '回收站']]
        return h('section', { className: 'sd-manager', 'aria-label': '会话管理' },
          h('div', { className: 'sd-stack' },
            h('h2', { className: 'sd-title' }, '会话管理'),
            h('p', { className: 'sd-subtle' }, '移入回收站的会话可以恢复；直接彻底删除的会话不能恢复。')),
          h('div', { className: 'sd-views', role: 'group', 'aria-label': '会话视图' }, views.map(([name, label]) =>
            h('button', { key: name, type: 'button', className: 'sd-btn', disabled: loading || busy,
              'aria-pressed': view === name, onClick: () => switchView(name) }, label))),
          h('div', { role: 'status', className: 'sd-stack' },
            (busy || loading) && h('p', { className: 'sd-subtle' }, busy ? '正在处理操作…' : '正在加载…'),
            result && h('p', null, result.summary),
            result?.failed.length > 0 && h('ul', { className: 'sd-failures sd-danger' }, result.failed.map(row =>
              h('li', { key: row.sessionId }, `${row.title || row.sessionId}：${row.error}`)))),
          loadError && h('div', { className: 'sd-views' },
            h('p', { role: 'alert', className: 'sd-danger' }, `列表刷新失败：${loadError}`),
            h('button', { type: 'button', className: 'sd-btn', disabled: loading || busy, onClick: () => void reload() }, '重试')),
          rows && (visible.length === 0
            ? h('p', { className: 'sd-empty' }, icon(inTrash ? 'trash' : 'list'), inTrash ? '回收站为空。' : '没有会话。')
            : h('div', { className: 'sd-list', 'aria-busy': loading || busy },
              h('div', { className: 'sd-bar' },
                h('div', { className: 'sd-select' },
                  h('label', { className: 'sd-select' }, h('input', { type: 'checkbox', className: 'sd-check', checked: allPicked,
                    disabled: locked || !selectable.length,
                    ref: node => { if (node) node.indeterminate = !allPicked && picked.length > 0 },
                    onChange: () => setSelected(allPicked ? [] : selectable.map(row => row.sessionId)),
                  }), '全选'), h('span', { className: 'sd-subtle' }, `已选 ${picked.length} 个`)),
                h('div', { className: 'sd-actions', role: 'group', 'aria-label': '批量操作' }, inTrash ? [
                  button('restore', picked, { batch: true }), button('purge', picked, { batch: true, separate: true }),
                  button('clear', visible, { batch: true }),
                ] : [button('move', picked, { batch: true }), button('direct-delete', picked, { batch: true, separate: true })])),
              h('ul', { className: 'sd-rows' }, visible.map(row => {
                const checked = selectedIds.has(row.sessionId)
                return h('li', { key: row.sessionId, className: 'sd-row', 'data-selected': checked },
                  h('div', { className: 'sd-row-main' },
                    h('input', { type: 'checkbox', className: 'sd-check', checked, disabled: locked || (!inTrash && !row.manageable),
                      'aria-label': `选择 ${row.title}`,
                      onChange: () => setSelected(previous => checked
                        ? previous.filter(id => id !== row.sessionId) : [...previous, row.sessionId]) }),
                    h('div', { className: 'sd-stack' }, h('strong', { className: 'sd-name' }, row.title),
                      h('p', { className: 'sd-meta sd-subtle' },
                        h('span', null, row.workspace),
                        h('span', null, `${inTrash ? '删除于' : row.lastActivityAt != null ? '最近活动' : row.createdAt != null ? '创建于' : '最近活动'} ${dateText(inTrash ? row.deletedAt : row.lastActivityAt ?? row.createdAt)}`),
                        h('span', null, sizeText(row.bytes)),
                        row.running && h('span', { className: 'sd-running' }, '运行中')),
                      !inTrash && !row.manageable && h('p', { className: 'sd-meta sd-subtle' }, '此会话没有可安全删除的独立日志。'))),
                  h('div', { className: 'sd-actions' }, inTrash ? [
                    row.phase !== 'purging' && button('restore', [row], { label: row.phase === 'restoring' ? '继续恢复' : '恢复' }),
                    row.phase === 'moving' && button('move', [row], { label: '完成移入' }),
                    ['ready', 'purging'].includes(row.phase) && button('purge', [row], { separate: true }),
                  ] : row.manageable ? [button('move', [row]), button('direct-delete', [row], { separate: true })] : null))
              })))))
      }

      let fallback
      const attachMenus = service => {
        fallback?.()
        fallback = undefined
        menus = service
        const off = menus.register({
          id: 'dsh-plugin-session-delete.move', target: 'session', order: 700,
          resolve: ({ sessionId, displayTitle }) => valid(sessionId) ? [{
            id: 'delete', label: '删除会话', danger: true, afterContent: true,
            run: () => sidebarAction('move', sessionId, displayTitle),
          }, {
            id: 'direct-delete', label: '彻底删除…', danger: true, afterContent: true,
            run: () => sidebarAction('direct-delete', sessionId, displayTitle),
          }] : [],
        })
        return () => {
          off()
          menus = undefined
          if (!disposed) fallback = installFallback()
        }
      }

      ctx.effect(() => {
        const style = element('style', styles)
        document.head.append(style)
        if (!ctx.get('contextMenus')) fallback = installFallback()
        return () => {
          disposed = true
          fallback?.()
          style.remove()
          document.querySelectorAll('dialog[data-dsh-session-trash="dialog"]').forEach(node => node.close())
        }
      })
      ctx.inject(['contextMenus'], scope => scope.effect(() => attachMenus(scope.contextMenus)))
      const header = 'conversation.session.header.actions'
      ctx.slots.inject(header, () => {
        ctx.slots.register({ name: header, id: 'session-delete', order: 30 }, headerAction('move', '删除会话', 'trash'))
        ctx.slots.register({ name: header, id: 'session-direct-delete', order: 31 }, headerAction('direct-delete', '直接彻底删除…', 'remove'))
      })
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'session-trash', order: 90, label: '会话管理',
      }, Management))
    }

    return { apply, inject: ['slots'] }
  },
})
