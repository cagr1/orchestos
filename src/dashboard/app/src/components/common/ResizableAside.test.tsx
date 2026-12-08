import { expect, test } from 'bun:test'

function resize(custom: boolean) {
  const result = Bun.spawnSync([
    'bun',
    '-e',
    `
    import { mock } from 'bun:test';
    import * as React from 'react';
    const slots = [], effects = [];
    let cursor = 0, initial = true;
    mock.module('react', () => ({
      ...React,
      useState(value) {
        const index = cursor++;
        if (initial) slots[index] = typeof value === 'function' ? value() : value;
        return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }];
      },
      useRef(value) {
        const index = cursor++;
        if (initial) slots[index] = { current: value };
        return slots[index];
      },
      useEffect(effect) { effects.push(effect) },
    }));
    const values = new Map([
      ['orchestos-dev-browser-width', '720'],
      ['orchestos-aside-right-width-v2', '400'],
    ]);
    globalThis.localStorage = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    };
    const { ResizableAside } = await import(${JSON.stringify(`${import.meta.dir}/ResizableAside.tsx`)});
    const props = { side: 'right', className: '', children: null,
      ...(${custom} ? { storageId: 'orchestos-dev-browser-width', limits: { min: 360, max: 1400, initial: 560 } } : {}) };
    function render() {
      cursor = 0; effects.length = 0;
      const tree = ResizableAside(props);
      initial = false;
      for (const effect of effects) effect();
      return tree;
    }
    let tree = render();
    const first = tree.props.style.width;
    tree.props.children[0].props.children[0].props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} });
    tree = render();
    process.stdout.write(JSON.stringify({ first, width: tree.props.style.width, values: Object.fromEntries(values) }));
  `,
  ])
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return JSON.parse(result.stdout.toString())
}

test('custom browser limits and storage stay independent from the inspector', () => {
  const result = resize(true)
  expect(result.first).toBe(720)
  expect(result.width).toBe(736)
  expect(result.values['orchestos-dev-browser-width']).toBe('736')
  expect(result.values['orchestos-aside-right-width-v2']).toBe('400')
})

test('existing asides retain their limits and storage key', () => {
  const result = resize(false)
  expect(result.first).toBe(400)
  expect(result.width).toBe(416)
  expect(result.values['orchestos-aside-right-width-v2']).toBe('416')
  expect(result.values['orchestos-dev-browser-width']).toBe('720')
})
