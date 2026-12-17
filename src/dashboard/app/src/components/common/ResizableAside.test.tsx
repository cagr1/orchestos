import { expect, test } from 'bun:test'

test('separator uses 8px and 32px, cancels a drag on Escape and resets on double click', () => {
  const result = Bun.spawnSync([
    'bun',
    '-e',
    `
    import { mock } from 'bun:test';
    import * as React from 'react';
    const ref = { current: null };
    mock.module('react', () => ({
      ...React,
      useState: () => [false, () => {}],
      useRef: () => ref,
      useEffect: () => {},
      useSyncExternalStore: () => false,
    }));
    const { ResizeSeparator } = await import(${JSON.stringify(`${import.meta.dir}/ResizableAside.tsx`)});
    let width = 500, draft, resets = 0, captured = false;
    const control = () => ({
      value: draft ?? width, min: 360, max: 600, scale: 1,
      onDrag: next => { draft = next },
      onCommit: next => { width = next; draft = undefined },
      onCancel: () => { draft = undefined },
      onReset: () => { width = 471; resets++ },
    });
    const render = () => ResizeSeparator({ side: 'right', control: control() }).props.children[0].props;
    const target = {
      focus() {},
      setPointerCapture() { captured = true },
      hasPointerCapture() { return captured },
      releasePointerCapture() { captured = false },
    };
    const event = { button: 0, clientX: 400, pointerId: 1, currentTarget: target,
      preventDefault() {}, stopPropagation() {} };
    const key = (key, shiftKey = false) => render().onKeyDown({ ...event, key, shiftKey });
    const aria = () => {
      const props = render();
      return [props.role, props['aria-orientation'], props['aria-valuenow'], props['aria-valuemin'], props['aria-valuemax']];
    };
    const initial = aria();
    key('ArrowLeft');
    const arrow = width;
    key('ArrowRight', true);
    const shift = width;
    render().onPointerDown(event);
    render().onPointerMove({ ...event, clientX: 350 });
    const dragging = aria();
    key('Escape');
    const cancelled = [aria(), captured];
    render().onDoubleClick();
    process.stdout.write(JSON.stringify({ initial, arrow, shift, dragging, cancelled, reset: aria(), resets }));
  `,
  ])
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  expect(JSON.parse(result.stdout.toString())).toEqual({
    initial: ['separator', 'vertical', 500, 360, 600],
    arrow: 508,
    shift: 476,
    dragging: ['separator', 'vertical', 526, 360, 600],
    cancelled: [['separator', 'vertical', 476, 360, 600], false],
    reset: ['separator', 'vertical', 471, 360, 600],
    resets: 1,
  })
})
