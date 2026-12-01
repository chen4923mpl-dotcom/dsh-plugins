// DSH serves client entries as classic ModuleLoader bundles in the Web view.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-session-delete',
  factory(require) {
    const { createElement: h, useEffect, useState } = require('react')
    const endpoint = '/api/dsh-plugin-session-delete'
    const danger = { color: 'var(--dsw-alias-state-error-primary, #d13438)' }
    const empty = { rows: [], message: '正在加载…', busy: true }
    const valid = id => typeof id === 'string'
      && /^(?:session-)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
    const key = id => id?.replace(/^session-/i, '').toLowerCase()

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

    function element(tag, text) {
      const node = document.createElement(tag)
      if (text) node.textContent = text
      return node
    }

    function showDialog(title, message, confirmLabel, acknowledge = false, cancelable = true) {
      return new Promise(resolve => {
        const dialog = element('dialog')
        dialog.setAttribute('aria-label', title)
        dialog.style.cssText = [
          'max-width:min(30rem,90vw)', 'padding:20px', 'border-radius:12px',
          'border:1px solid currentColor', 'color:inherit', 'background:Canvas',
        ].join(';')
        const form = element('form')
        form.method = 'dialog'
        const heading = element('h2', title)
        const body = element('p', message)
        const cancel = element('button', '取消')
        cancel.value = 'cancel'
        cancel.autofocus = true
        const confirm = element('button', confirmLabel)
        confirm.value = 'confirm'
        Object.assign(confirm.style, danger)
        form.append(heading, body)
        if (acknowledge) {
          const label = element('label', '我已了解后果')
          const checkbox = element('input')
          checkbox.type = 'checkbox'
          confirm.disabled = true
          checkbox.addEventListener('change', () => { confirm.disabled = !checkbox.checked })
          label.prepend(checkbox)
          form.append(label, element('br'))
        }
        if (cancelable) form.append(cancel, ' ')
        form.append(confirm)
        dialog.append(form)
        dialog.addEventListener('close', () => {
          dialog.remove()
          resolve(dialog.returnValue === 'confirm')
        }, { once: true })
        dialog.dataset.dshSessionTrash = 'dialog'
        document.body.append(dialog)
        dialog.showModal()
      })
    }

    function apply(ctx) {
      let menus
      let disposed = false
      const report = (text, success) => {
        if (disposed) return
        if (menus?.notify) menus.notify(text, success)
        else void showDialog('会话回收站', text, '知道了', false, false)
      }

      function refreshSessions() {
        const sessions = ctx.get('sessions')
        return typeof sessions?.refresh === 'function' ? sessions.refresh() : sessions?.refreshList?.()
      }

      function isCurrent(id) {
        const sessions = ctx.get('sessions')
        const current = sessions?.list?.getSnapshot?.()?.current
        const selected = document.querySelector('[data-row-key^="session:"][aria-selected="true"]')
          ?.getAttribute('data-row-key')?.slice(8)
        return key(current) === key(id) || key(selected) === key(id)
      }

      let choosing = false
      async function confirmMove(sessionId, displayTitle, header = false) {
        if (!valid(sessionId) || choosing || disposed) return
        choosing = true
        try {
          const info = await request('inspect', { sessionId })
          if (disposed) return
          const title = info.title || displayTitle || sessionId
          const running = info.running
            ? '此会话正在运行，确认后将先停止相关活动。'
            : '如有运行中的活动，确认后将先停止。'
          const confirmed = await showDialog('删除会话',
            `将「${title}」移到回收站？${running}可在「设置 → 会话回收站」恢复。`, '移到回收站')
          if (!confirmed || disposed) return
          const current = header || isCurrent(sessionId)
          await request('move', { sessionId, title, confirmed })
          if (disposed) return
          try {
            await refreshSessions()
          } catch {
            report('会话已移到回收站。列表刷新失败，请重新打开 DSH 页面。', true)
            return
          }
          report(current ? '当前会话已移到回收站。请切换到其他会话或新建会话。' : '会话已移到回收站。', true)
        } catch (error) {
          report(error.message, false)
        } finally {
          choosing = false
        }
      }

      function installFallback() {
        const selector = '[class*="sessionRow"][class*="menuOpen"]'
        const update = () => {
          const row = document.querySelector(selector)
          const menu = row?.querySelector('[role="menu"]') ??
            (row && document.querySelectorAll('[role="menu"]').length === 1
              ? document.querySelector('[role="menu"]') : null)
          if (!menu) return
          const title = row.querySelector('[class*="title"]')?.textContent?.trim()
          let id = row.getAttribute('data-session-id') ??
            row.getAttribute('data-row-key')?.replace(/^session:/, '')
          if (id == null && title) {
            const byId = ctx.get('sessions')?.list?.getSnapshot?.()?.byId ?? {}
            const matches = Object.entries(byId).filter(([, item]) => item.title?.trim() === title)
            if (matches.length === 1) id = matches[0][0]
          }
          const existing = menu.querySelector('[data-dsh-session-trash="menu"]')
          if (existing && existing.dataset.sessionId === id) return
          existing?.remove()
          if (!valid(id)) return
          const item = element('button', '删除会话')
          item.type = 'button'
          item.setAttribute('role', 'menuitem')
          item.dataset.dshSessionTrash = 'menu'
          item.dataset.sessionId = id
          item.style.cssText = 'display:block;width:100%;padding:6px 12px;background:none;border:0;text-align:start'
          Object.assign(item.style, danger)
          item.addEventListener('click', event => {
            event.stopPropagation()
            if (document.querySelector(selector) === row) void confirmMove(id, title)
          })
          menu.append(item)
        }
        const observer = new MutationObserver(update)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
        update()
        return () => {
          observer.disconnect()
          document.querySelectorAll('[data-dsh-session-trash="menu"]').forEach(node => node.remove())
        }
      }

      function HeaderDelete({ sessionId }) {
        if (!valid(sessionId)) return null
        return h('button', {
          type: 'button', style: danger, title: '删除会话', 'aria-label': '删除会话',
          onClick: () => { void confirmMove(sessionId, undefined, true) },
        }, '🗑')
      }

      function TrashSettings() {
        const [view, setView] = useState(empty)

        async function refresh(message = '') {
          try {
            const { items } = await request()
            setView({ rows: items, message, busy: false })
          } catch (error) {
            setView(prev => ({ ...prev, message: error.message, busy: false }))
          }
        }

        useEffect(() => { void refresh() }, [])

        async function act(action, row) {
          setView(prev => ({ ...prev, busy: true, message: '' }))
          const permanent = action === 'purge' || action === 'clear'
          try {
            if (permanent) {
              const label = action === 'clear' ? '清空回收站' : '彻底删除'
              const subject = row ? `「${row.title}」` : '回收站中的所有会话'
              const accepted = await showDialog(label, `将永久删除${subject}，此操作无法撤销。`, label, true)
              if (!accepted || disposed) {
                setView(prev => ({ ...prev, busy: false }))
                return
              }
            }
            await request(action, {
              sessionId: row?.sessionId, confirmed: action === 'move', acknowledged: permanent,
            })
            await refresh(action === 'restore' ? '会话已恢复。' : '操作已完成。')
            if (action === 'restore' || action === 'move') await refreshSessions()
          } catch (error) {
            await refresh(error.message)
          }
        }

        const button = (label, action, row, destructive = false) => h('button', {
          type: 'button', disabled: view.busy, style: destructive ? danger : undefined,
          key: action, onClick: () => { void act(action, row) },
        }, label)
        return h('section', null,
          h('p', { role: 'status' }, view.message || (view.rows.length ? '' : '回收站为空')),
          view.rows.length > 0 && button('清空回收站', 'clear', undefined, true),
          h('ul', { style: { paddingInlineStart: '1.25rem' } }, view.rows.map(row => h('li', {
            key: row.sessionId, style: { marginBlock: '1rem' },
          },
          h('strong', null, row.title),
          h('p', null, `${row.workspace} · ${new Date(row.deletedAt).toLocaleString()} · ${row.bytes.toLocaleString()} 字节`),
          row.phase !== 'purging' && button(row.phase === 'restoring' ? '继续恢复' : '恢复', 'restore', row),
          ' ',
          row.phase === 'moving' && button('完成移入', 'move', row),
          ['ready', 'purging'].includes(row.phase) && button('彻底删除', 'purge', row, true),
          ))),
        )
      }

      let fallback
      const attachMenus = service => {
        fallback?.()
        fallback = undefined
        menus = service
        const off = menus.register({
          id: 'dsh-plugin-session-delete.move',
          target: 'session',
          order: 700,
          resolve: ({ sessionId, displayTitle }) => valid(sessionId) ? [{
            id: 'delete', label: '删除会话', danger: true, afterContent: true,
            run: () => confirmMove(sessionId, displayTitle),
          }] : [],
        })
        return () => {
          off()
          menus = undefined
          if (!disposed) fallback = installFallback()
        }
      }

      ctx.effect(() => {
        if (!ctx.get('contextMenus')) fallback = installFallback()
        return () => {
          disposed = true
          fallback?.()
          document.querySelectorAll('dialog[data-dsh-session-trash="dialog"]').forEach(node => node.close())
        }
      })
      ctx.inject(['contextMenus'], scope => scope.effect(() => attachMenus(scope.contextMenus)))
      const header = 'conversation.session.header.actions'
      ctx.slots.inject(header, () => ctx.slots.register({ name: header, id: 'session-delete', order: 30 }, HeaderDelete))
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'session-trash', order: 90, label: '会话回收站',
      }, TrashSettings))
    }

    return { apply, inject: ['slots'] }
  },
})
