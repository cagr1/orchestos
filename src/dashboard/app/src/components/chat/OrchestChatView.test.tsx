import { expect, test } from 'bun:test'
import { Children, createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatThread } from '../../types/orchestos'
import { OrchestChatView } from './OrchestChatView'

test('Edit appears beneath every user message, disabled during a turn', async () => {
  const messages: ChatThread['messages'] = [
    { id: '1', role: 'user', content: 'Old question', timestamp: '' },
    { id: '2', role: 'assistant', content: 'Old answer', timestamp: '' },
    { id: '3', role: 'user', content: 'Last question', timestamp: '' },
    { id: '4', role: 'assistant', content: 'Last answer', timestamp: '' },
  ]
  for (const running of [false, true]) {
    let tree: ReturnType<typeof OrchestChatView>
    function Capture() {
      tree = OrchestChatView({
        thread: {
          id: 'edit-test',
          projectId: null,
          title: 'Test',
          agent: 'claude',
          mode: 'orchestrator',
          status: 'active',
          createdAt: '',
          updatedAt: '',
          tokenCount: 0,
          costUsd: 0,
          messages,
          running,
        },
        onSendMessage: () => {},
      })
      return null
    }
    renderToStaticMarkup(createElement(Capture))
    const editable: string[] = []
    function visit(node: ReactNode, messageId = '') {
      Children.forEach(node, (child) => {
        if (!isValidElement<{ children?: ReactNode; actions?: ReactNode }>(child)) return
        if (child.type === 'button' && child.props.children === 'Edit') {
          editable.push(messageId)
          expect((child.props as { disabled?: boolean }).disabled).toBe(running)
        }
        if (child.props.actions) visit(child.props.actions, String(child.key))
        visit(child.props.children, messageId)
      })
    }
    visit(await tree)
    expect(editable).toEqual(['1', '3'])
  }
})
