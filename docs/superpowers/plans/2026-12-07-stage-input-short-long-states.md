# Stage Input Short/Long States Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the Stage composer compact for one-line drafts and expand it into a full-width multiline editor for longer drafts, with a standalone circular add-file button beside the input shell.

**Architecture:** Keep the existing `Glass` composer shell and native controlled `textarea`; extract the Stage expansion decision into pure helpers and test them. Reuse fixed short/long width measurements to prevent layout oscillation, observe control group width changes, and use the installed Liquid Glass UI `GlassButton` for a standalone add button left of the shell and the send action inside it.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, Vitest, existing `glisse` Glass shell, Liquid Glass UI `GlassButton`.

## Global Constraints

- Keep `src/renderer/components/liquid-glass/` files unchanged; adapt components only through public props, `className`, and project CSS.
- Keep the native `textarea` for multiline input; Liquid Glass UI has no multiline `GlassTextarea`.
- Change Stage layout only; preserve Chat layout and send behavior.
- Use `npm test`, which runs Vitest with Electron's Node ABI; do not invoke `npx vitest`.
- Run `npm run typecheck`, `npm test`, and `npm run build` in that order; inspect Stage short and long states with `npm run dev`.

---

### Task 1: Add a tested Stage expansion decision

**Files:**
- Create: `src/renderer/components/inputbar-layout.ts`
- Create: `src/renderer/components/__tests__/inputbar-layout.test.ts`

**Interfaces:**
- Produces `STAGE_COMPACT_MIN_WIDTH`, `stageInputWidths({ compactContentWidth, expandedContentWidth, leftWidth, rightWidth, gap })`, `stageControlWidthsChanged(previous, next)`, and `shouldExpandStageInput({ collapsedWidth, contentHeight, oneLineHeight })` for `InputBar.tsx`.
- The helper returns `true` when the collapsed text width is under 120px or the measured text height exceeds one line.
- `stageInputWidths` returns the compact text width after subtracting both control groups and two gaps, plus the full expanded content width.
- `stageControlWidthsChanged` reports when the permission/tool or right action group changes width independently of the Stage column.

- [ ] **Step 1: Write the failing unit tests**

Create `src/renderer/components/__tests__/inputbar-layout.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { shouldExpandStageInput, stageControlWidthsChanged, stageInputWidths } from '../inputbar-layout'

describe('shouldExpandStageInput', () => {
  it('keeps a one-line draft compact when at least 120px remain for text', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 120, contentHeight: 28, oneLineHeight: 28 })).toBe(false)
  })

  it('expands a draft that wraps beyond one line', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 240, contentHeight: 48, oneLineHeight: 28 })).toBe(true)
  })

  it('expands when controls leave less than 120px for the text', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 119, contentHeight: 28, oneLineHeight: 28 })).toBe(true)
  })

  it('reserves both control groups and gaps in the compact layout', () => {
    expect(stageInputWidths({ compactContentWidth: 600, expandedContentWidth: 592, leftWidth: 80, rightWidth: 240, gap: 8 })).toEqual({
      collapsedWidth: 264,
      expandedWidth: 592,
    })
  })

  it('requests remeasurement when a control group changes width', () => {
    expect(stageControlWidthsChanged(
      { leftWidth: 80, rightWidth: 240 },
      { leftWidth: 80, rightWidth: 264 },
    )).toBe(true)
  })

  it('skips remeasurement when both control groups keep their widths', () => {
    expect(stageControlWidthsChanged(
      { leftWidth: 80, rightWidth: 240 },
      { leftWidth: 80, rightWidth: 240 },
    )).toBe(false)
  })
})
```

- [ ] **Step 2: Run the test and confirm the missing helper fails**

Run: `npm test -- src/renderer/components/__tests__/inputbar-layout.test.ts`

Expected: the test file fails to resolve `../inputbar-layout`.

- [ ] **Step 3: Implement the minimal helper**

Create `src/renderer/components/inputbar-layout.ts`:

```ts
export const STAGE_COMPACT_MIN_WIDTH = 120

export interface StageInputLayoutMetrics {
  collapsedWidth: number
  contentHeight: number
  oneLineHeight: number
}

export interface StageInputWidthMetrics {
  compactContentWidth: number
  expandedContentWidth: number
  leftWidth: number
  rightWidth: number
  gap: number
}

export interface StageControlWidths {
  leftWidth: number
  rightWidth: number
}

export function stageControlWidthsChanged(previous: StageControlWidths, next: StageControlWidths): boolean {
  return previous.leftWidth !== next.leftWidth || previous.rightWidth !== next.rightWidth
}

export function stageInputWidths({ compactContentWidth, expandedContentWidth, leftWidth, rightWidth, gap }: StageInputWidthMetrics) {
  return {
    collapsedWidth: compactContentWidth - leftWidth - rightWidth - gap * 2,
    expandedWidth: expandedContentWidth,
  }
}

export function shouldExpandStageInput({
  collapsedWidth,
  contentHeight,
  oneLineHeight,
}: StageInputLayoutMetrics): boolean {
  return collapsedWidth < STAGE_COMPACT_MIN_WIDTH || contentHeight > oneLineHeight
}
```

- [ ] **Step 4: Re-run the focused test**

Run: `npm test -- src/renderer/components/__tests__/inputbar-layout.test.ts`

Expected: all 6 tests pass.

- [ ] **Step 5: Commit the independently tested layout rule**

```bash
git add src/renderer/components/inputbar-layout.ts src/renderer/components/__tests__/inputbar-layout.test.ts
git commit -m "test(stage): cover compact input expansion threshold"
```

### Task 2: Apply the two layouts and Liquid Glass actions

**Files:**
- Modify: `src/renderer/components/InputBar.tsx`
- Modify: `src/renderer/styles/globals.css`

**Interfaces:**
- Consumes `stageInputWidths`, `stageControlWidthsChanged`, and `shouldExpandStageInput` from Task 1.
- Keeps existing `onSend`, `onCancel`, file picker, permission, model, voice, effort, and attachment-menu interfaces unchanged.

- [ ] **Step 1: Add Stage-only width measurement and replace the forced expanded state**

Import the tested helper in `InputBar.tsx`:

```ts
import { shouldExpandStageInput, stageControlWidthsChanged, stageInputWidths } from './inputbar-layout'
```

Use the tested `stageInputWidths` helper to measure the Stage shell beside the existing `widthsOf`. Compute both content widths independently of the current state: `clientWidth` excludes the shell border, and subtracting the fixed compact padding of 8px on each side yields the compact content width; subtracting the expanded padding of 12px on each side yields the expanded content width. Read the compact gap from a CSS variable so it stays 8px even while the expanded layout is active. Stage fields have no horizontal padding in either layout, so the compact field receives the compact width minus both in-shell control groups and their two gaps; the expanded field receives the expanded width:

```ts
function stageWidthsOf(pill: HTMLElement) {
  const cs = getComputedStyle(pill)
  const compactContentWidth = Math.max(0, pill.clientWidth - 16)
  const expandedContentWidth = Math.max(0, pill.clientWidth - 24)
  const leftW = (pill.querySelector('.inputbar-left') as HTMLElement | null)?.offsetWidth ?? 0
  const rightW = (pill.querySelector('.inputbar-right') as HTMLElement | null)?.offsetWidth ?? 0
  const gap = parseFloat(cs.getPropertyValue('--stage-compact-gap')) || 0
  return stageInputWidths({ compactContentWidth, expandedContentWidth, leftWidth: leftW, rightWidth: rightW, gap })
}
```

The Stage `.inputbar-left` contains its permission control only; the add-file button occupies a separate grid column outside the `Glass` shell. Extend the existing column `ResizeObserver` to observe `.inputbar-left` and `.inputbar-right` too, and use `stageControlWidthsChanged` to bump the measurement revision when either group width changes. This covers model-name, permission-label, and loading-control changes when the overall column width is unchanged.

Replace the `if (isStage) { needExpanded = true }` branch in the auto-size effect with:

```ts
if (isStage && pill) {
  const { collapsedWidth, expandedWidth } = stageWidthsOf(pill)
  const collapsedHeight = collapsedWidth > 0 ? measureAt(collapsedWidth) : el.scrollHeight
  needExpanded = shouldExpandStageInput({
    collapsedWidth,
    contentHeight: collapsedHeight,
    oneLineHeight: oneLine,
  })
  targetWidth = needExpanded ? expandedWidth : collapsedWidth
} else if (isStage) {
  needExpanded = el.scrollHeight > oneLine
} else if (pill) {
  const { collapsedWidth, expandedWidth } = widthsOf(pill)
  needExpanded = collapsedWidth > 0
    ? measureAt(collapsedWidth) > oneLine
    : el.scrollHeight > oneLine
  targetWidth = needExpanded ? expandedWidth : collapsedWidth
} else {
  needExpanded = el.scrollHeight > oneLine
}
```

Keep the later height clamp and `overflowY` assignment unchanged so Stage drafts still cap at four lines and then scroll internally.

- [ ] **Step 2: Make Stage shell geometry depend on the measured state**

In the `Glass` inline style, replace the Stage-only fixed dimensions with state-dependent values:

```tsx
minHeight: isStage ? (expanded ? 84 : 42) : 36,
padding: isStage ? (expanded ? '12px 12px 8px' : '4px 8px') : '3px',
borderRadius: isStage && expanded ? 20 : 18,
```

Keep the existing voice-recording `--lg-edge` override. At 42px, the compact shell contains its two-pixel border, four-pixel vertical padding, and 32px controls without clipping.

- [ ] **Step 3: Put the Stage add action in a separate circular grid cell**

Import `GlassButton` from `@/components/liquid-glass/glass-button`. Keep the `.inputbar-plus-root` wrapper and `plusRootRef` so the existing file menu remains anchored correctly. Render the Stage add button as a sibling immediately before the `Glass` shell:

```tsx
{isStage && (
  <div className="inputbar-plus-root inputbar-stage-plus-root" ref={plusRootRef} data-expanded={expanded}>
  <GlassButton
    size="sm"
    className="inputbar-stage-glass-action !h-8 !w-8 !min-w-8 !px-0 focus-visible:!ring-0 focus-visible:!ring-offset-0"
    aria-label="添加文件"
    title="添加文件"
    onClick={togglePlusMenu}
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" style={{ transform: plusMenuOpen ? 'rotate(45deg)' : undefined }}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  </GlassButton>
  </div>
)}
```

Inside `.inputbar-left`, render the existing plus button only in Chat; Stage keeps only its permission control there. Keep `plusRootRef` on Chat's existing wrapper and Stage's outside wrapper so the attachment menu remains anchored to the clicked button in each mode:

```tsx
{!isStage && (
  <div className="inputbar-plus-root" ref={plusRootRef}>
  <button className="stage-icon-btn" onClick={togglePlusMenu} title="添加文件" style={{ borderRadius: 999 }}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  </button>
  </div>
)}
```

- [ ] **Step 4: Put the Stage send action on `GlassButton`**

Replace the current Stage-only send `<button>` with:

```tsx
<GlassButton
  size="sm"
  material="tinted"
  className="inputbar-send-btn inputbar-stage-glass-action !px-0 focus-visible:!ring-0 focus-visible:!ring-offset-0"
  onClick={handleSubmit}
  disabled={!input.trim() || voice.isTranscribing}
  title="发送"
  aria-label="发送"
>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 19V5" />
    <path d="M6.5 10.5L12 5l5.5 5.5" />
  </svg>
</GlassButton>
```

Keep the existing stop-generation and voice buttons unchanged.

- [ ] **Step 5: Add compact Stage CSS and neutral GlassButton focus treatment**

Add the following after the existing Stage input rules in `globals.css`; keep the current expanded Stage rules as the long state:

```css
.chat-column.stage-input-column {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr);
  column-gap: 8px;
  row-gap: 4px;
  align-items: start;
}
.inputbar-stage-plus-root {
  grid-column: 1;
  grid-row: 1;
  justify-self: center;
  align-self: center;
  width: 32px;
  height: 32px;
}
.inputbar-stage-plus-root[data-expanded='true'] {
  align-self: start;
  margin-top: 11px;
}
.inputbar-dock[data-input-mode='stage'],
.inputbar-stage-status {
  grid-column: 2;
}
.inputbar-dock[data-input-mode='stage'] { grid-row: 1; }

.inputbar-dock[data-input-mode='stage']:not([data-expanded='true']) {
  flex-wrap: nowrap;
  align-items: center;
  align-content: center;
  gap: var(--stage-compact-gap);
}
.inputbar-dock[data-input-mode='stage']:not([data-expanded='true']) .inputbar-left {
  order: 0;
}
.inputbar-dock[data-input-mode='stage']:not([data-expanded='true']) .inputbar-field {
  order: 1;
  flex: 1 1 auto;
  min-height: 24px;
  align-items: center;
}
.inputbar-dock[data-input-mode='stage']:not([data-expanded='true']) .inputbar-right {
  order: 2;
  margin-left: 0;
}
.inputbar-stage-glass-action:focus-visible {
  outline: 1px solid var(--stage-border-active);
  outline-offset: 2px;
}
```

Define `--stage-compact-gap: 8px` in the existing `.inputbar-dock[data-input-mode='stage']` rule so width measurement stays tied to the compact geometry while the expanded layout is active.

- [ ] **Step 6: Verify the layout helper, project types, and full test suite**

Run: `npm test -- src/renderer/components/__tests__/inputbar-layout.test.ts`

Expected: all 6 helper tests pass.

Then run in order:

```bash
npm run typecheck
npm test
npm run build
```

Expected: each command exits with code 0.

- [ ] **Step 7: Inspect both Stage states in dev**

Run `npm run dev` if the existing dev process is not active. In Stage, verify an empty or short draft uses one row and the standalone circular add button sits outside the shell; type enough text to wrap and verify the editor uses the full top row with controls beneath and the add button aligns to the first text row; delete back to one line and verify it returns to compact. Also verify the attachment menu remains anchored to the external button, the status row aligns under the shell, Shift+Enter, IME confirmation, Enter send, permission and effort controls, model selection, voice, disabled send state, and that the taller composer does not cover the last canvas message. Confirm Chat still uses its prior layout.

- [ ] **Step 8: Commit the Stage composer change**

```bash
git add src/renderer/components/InputBar.tsx src/renderer/styles/globals.css
git commit -m "feat(stage): compact short input and expand long drafts"
```

Push `master` after the verification commands and confirm `git status -sb` reports the local branch synchronized with `origin/master`.
