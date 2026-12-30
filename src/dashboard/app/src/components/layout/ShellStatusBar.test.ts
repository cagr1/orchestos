import { afterEach, describe, expect, test } from 'bun:test'
import { Children, cloneElement, createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Tooltip } from '@/components/ui/tooltip'
import type { SessionStatus } from '../../types/orchestos'
import {
  formatCountdown,
  formatCreditExpiry,
  formatReset,
  mapQuotas,
  quotaTone,
  ShellStatusBar,
} from './ShellStatusBar'

// Inspect tooltip content before Radix portals it; SSR only includes the closed trigger.
function renderStatusBar(status: SessionStatus) {
  function exposeTooltips(node: ReactNode): ReactNode {
    if (Array.isArray(node)) return Children.map(node, exposeTooltips)
    if (!isValidElement<{ children?: ReactNode; content?: ReactNode }>(node)) return node
    if (node.type === Tooltip) {
      return createElement(
        'div',
        { 'data-tooltip': node.props.content },
        exposeTooltips(node.props.children),
      )
    }
    return cloneElement(node, {}, exposeTooltips(node.props.children))
  }
  // ShellStatusBar es síncrono: su tipo de retorno de FC admite Promise, pero aquí siempre es ReactNode.
  return renderToStaticMarkup(
    createElement(() => exposeTooltips(ShellStatusBar({ status }) as ReactNode)),
  )
}

describe('quotaTone', () => {
  test.each([
    [null, 'normal'],
    [100, 'normal'],
    [51, 'normal'],
    [50, 'caution'],
    [31, 'caution'],
    [30, 'warning'],
    [10, 'warning'],
    [9, 'error'],
    [0, 'error'],
  ] as const)('maps %s remaining to %s', (remaining, tone) => {
    expect(quotaTone(remaining)).toBe(tone)
  })
})

describe('formatCountdown', () => {
  const originalNow = Date.now

  afterEach(() => {
    Date.now = originalNow
  })

  test('formats days, hours, and minutes as a countdown', () => {
    const now = new Date('2026-09-22T12:00:00Z').getTime()
    Date.now = () => now

    expect(formatCountdown(now / 1000 + 5 * 86_400 + 14 * 3_600)).toBe('5D 14h')
    expect(formatCountdown(now / 1000 + 14 * 3_600 + 20 * 60)).toBe('14h 20m')
    expect(formatCountdown(now / 1000 + 20 * 60)).toBe('20m')
    expect(formatCountdown(null)).toBeUndefined()
    expect(formatCountdown(now / 1000 - 1)).toBeUndefined()
  })
})

describe('formatReset', () => {
  const originalNow = Date.now

  afterEach(() => {
    Date.now = originalNow
  })

  test('formats reset times both within and beyond 24 hours', () => {
    const now = new Date('2026-09-22T12:00:00Z').getTime()
    Date.now = () => now

    expect(formatReset(now / 1000 + 3 * 60 * 60)).toMatch(/^resets /)
    expect(formatReset(now / 1000 + 25 * 60 * 60)).toMatch(/^resets /)
  })

  test.each([null, '2026-09-22T11:00:00Z', 'invalid'])(
    'an expired window with old or unknown observation never invents 100%%: %s',
    (observedAt) => {
      const now = new Date('2026-09-22T12:00:00Z').getTime()
      Date.now = () => now

      const status: SessionStatus = {
        available: true,
        clis: [
          {
            id: 'claude',
            label: 'Claude Code',
            binary: 'claude',
            icon: 'claude',
            installed: true,
            functional: true,
            quotaSource: true,
            available: true,
            observedAt,
            context: null,
            rateLimits: {
              windows: [
                {
                  id: 'five_hour',
                  usedPct: 80,
                  remainingPct: 20,
                  windowMinutes: 300,
                  resetsAt: now / 1000 - 1,
                },
              ],
            },
          },
        ],
      }
      expect(mapQuotas(status)).toEqual([
        expect.objectContaining({
          quota5h: null,
          reset5h: undefined,
          missingData:
            observedAt && observedAt !== 'invalid' ? 'no data since 1 h' : 'no data, date unknown',
        }),
      ])
      const html = renderStatusBar(status)
      expect(html).toContain(
        observedAt && observedAt !== 'invalid' ? 'no data since 1 h' : 'no data, date unknown',
      )
      expect(html).not.toContain('100%')
      expect(html).not.toMatch(/style="width:[0-9.]+%/)
    },
  )

  test.each([300, 10080])(
    'a stale %s-minute window does not hide the other valid quota',
    (staleMinutes) => {
      const now = new Date('2026-09-22T12:00:00Z').getTime()
      Date.now = () => now
      const status: SessionStatus = {
        available: true,
        clis: [
          {
            id: 'claude',
            label: 'Claude',
            binary: 'claude',
            icon: 'claude',
            installed: true,
            functional: true,
            quotaSource: true,
            available: true,
            context: null,
            observedAt: new Date(now - 3_600_000).toISOString(),
            rateLimits: {
              windows: [300, 10080].map((windowMinutes) => ({
                id: windowMinutes === 300 ? 'five_hour' : 'seven_day',
                windowMinutes,
                usedPct: 10,
                resetsAt: now / 1000 + (windowMinutes === staleMinutes ? -1800 : 3600),
              })),
            },
          },
        ],
      }
      const quota = mapQuotas(status)[0]
      expect(quota?.quota5h).toBe(staleMinutes === 300 ? null : 90)
      expect(quota?.quotaWeekly).toBe(staleMinutes === 10080 ? null : 90)
      const html = renderStatusBar(status)
      expect(html).toContain('>10% used</span>')
      expect(html).toContain('style="width:10%"')
      expect(html).toContain(
        `${staleMinutes === 300 ? '10% weekly quota used' : '10% 5-hour quota used'} · no data since 1 h`,
      )
      expect(html).not.toContain('>—</span>')
    },
  )

  test('preserves 100% for a reading after reset and exposes wiring warning', () => {
    const now = new Date('2026-09-22T12:00:00Z').getTime()
    Date.now = () => now
    const status: SessionStatus = {
      available: true,
      clis: [
        {
          id: 'claude',
          label: 'Claude',
          binary: 'claude',
          icon: 'claude',
          installed: true,
          functional: true,
          quotaSource: true,
          available: true,
          observedAt: new Date(now).toISOString(),
          context: null,
          rateLimits: {
            windows: [
              { id: 'five_hour', usedPct: 80, windowMinutes: 300, resetsAt: now / 1000 - 1 },
            ],
          },
        },
      ],
    }
    expect(mapQuotas(status)[0]?.quota5h).toBe(100)
    const window = status.clis[0]?.rateLimits?.windows[0]
    if (!window) throw new Error('missing quota fixture')
    window.observedAt = new Date(now - 3_600_000).toISOString()
    expect(mapQuotas(status)[0]?.quota5h).toBeNull()
  })

  test('a CLI without rate limits retains the existing missing-data style', () => {
    const status: SessionStatus = {
      available: false,
      clis: [
        {
          id: 'claude',
          label: 'Claude',
          binary: 'claude',
          icon: 'claude',
          installed: true,
          functional: true,
          quotaSource: true,
          available: false,
          observedAt: null,
          context: null,
          rateLimits: null,
        },
      ],
    }
    const html = renderStatusBar(status)
    expect(html).toContain('>—</span>')
    expect(html).not.toContain('no data since')
  })

  test('maps consumed quota and weekly reset countdown for the popover', () => {
    const now = new Date('2026-09-22T12:00:00Z').getTime()
    Date.now = () => now
    const status: SessionStatus = {
      available: true,
      clis: [
        {
          id: 'codex',
          label: 'Codex',
          binary: 'codex',
          icon: 'codex',
          installed: true,
          functional: true,
          quotaSource: true,
          available: true,
          observedAt: null,
          context: null,
          rateLimits: {
            windows: [
              { id: 'five_hour', usedPct: 5, windowMinutes: 300, resetsAt: now / 1000 + 3600 },
              {
                id: 'weekly',
                usedPct: 10,
                windowMinutes: 10080,
                resetsAt: now / 1000 + 5 * 86_400 + 14 * 3_600,
              },
            ],
          },
        },
      ],
    }
    expect(mapQuotas(status)[0]?.resetWeekly).toBe('5D 14h')
    const html = renderStatusBar(status)
    expect(html).toContain('>5% used</span>')
    expect(html).toContain('data-tooltip="Codex: 5% 5-hour quota used"')
    expect(html).not.toContain('CLI Quotas')
  })

  test('labels weekly quota in the bar tooltip when the five-hour window is missing', () => {
    const status: SessionStatus = {
      available: true,
      clis: [
        {
          id: 'claude',
          label: 'Claude Code',
          binary: 'claude',
          icon: 'claude',
          installed: true,
          functional: true,
          quotaSource: true,
          available: true,
          observedAt: new Date().toISOString(),
          context: null,
          rateLimits: {
            windows: [{ id: 'seven_day', usedPct: 45, windowMinutes: 10080, resetsAt: null }],
          },
        },
      ],
    }
    expect(renderStatusBar(status)).toContain('data-tooltip="Claude Code: 45% weekly quota used"')
  })
})

describe('mapQuotas eligibility', () => {
  const cli = {
    id: 'fixture',
    label: 'Fixture',
    binary: 'fixture',
    icon: 'terminal',
    installed: true,
    functional: true,
    quotaSource: true,
    available: false,
    observedAt: null,
    context: null,
    rateLimits: null,
  }

  test('uses declared capability and health rather than installation or a fixed CLI list', () => {
    const status = {
      available: false,
      clis: [
        cli,
        { ...cli, id: 'opencode', quotaSource: false },
        { ...cli, id: 'signed-out', functional: false },
      ],
    }
    expect(mapQuotas(status).map((entry) => entry.id)).toEqual(['fixture'])
  })

  test('omits the entire quota section and refresh control when no CLI qualifies', () => {
    const status = {
      available: false,
      clis: [
        { ...cli, quotaSource: false },
        { ...cli, functional: false },
      ],
    }
    expect(mapQuotas(status)).toEqual([])
    expect(mapQuotas(null)).toEqual([])
    const html = renderToStaticMarkup(createElement(ShellStatusBar, { status, onRefresh() {} }))
    // CLI.2: the footer stays mounted (hidden) so the CLI updates entry can poll and reveal it.
    expect(html).toMatch(/^<footer class="hidden /)
    expect(html).not.toContain('data-quota-cli')
    expect(html).not.toContain('Refresh usage')
  })
})

describe('reset credit expiration', () => {
  test('formats days or hours and keeps an unknown expiration absent', () => {
    const now = Date.now() / 1000
    expect(formatCreditExpiry(now + 72 * 3600 + 60)).toBe('expires in 3d')
    expect(formatCreditExpiry(now + 2 * 3600 - 60)).toBe('expires in 2h')
    expect(formatCreditExpiry(null)).toBeUndefined()
  })
})

describe('OpenCode usage', () => {
  const opencode = (usageTokens5h: number | null | undefined) =>
    ({
      available: true,
      clis: [
        {
          id: 'opencode',
          label: 'OpenCode',
          binary: 'opencode',
          icon: 'opencode',
          installed: true,
          functional: true,
          quotaSource: false,
          available: false,
          observedAt: null,
          context: null,
          rateLimits: null,
          usageTokens5h,
        },
      ],
    }) as SessionStatus

  test('a CLI without quota windows shows its 5-hour tokens with its logo', () => {
    const html = renderStatusBar(opencode(249_779))
    expect(html).toContain('data-usage-cli="opencode"')
    expect(html).toContain('250k')
    expect(html).toContain('OpenCode: 249,779 tokens in the last 5 hours')
    expect(html).not.toContain('data-quota-cli="opencode"')
  })

  test('no usage source, no chip', () => {
    expect(mapQuotas(opencode(null))).toEqual([])
    expect(mapQuotas(opencode(undefined))).toEqual([])
  })
})
