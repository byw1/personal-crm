# Accessibility

The goal: everything works with a keyboard and a screen reader, text is
readable in light and dark, and nothing moves for people who ask it not to.

## Checked automatically

`e2e/a11y.e2e.ts` runs axe-core (WCAG 2.1 A and AA) over the main pages and a
person's page, in light and dark, on desktop and iPhone sizes. A new
violation fails CI. It can't judge everything: keep the rules below in mind.

## Rules

- **Text contrast.** Small secondary text is `text-neutral-500` on white and
  `dark:text-neutral-400` on dark. `globals.css` lifts a bare
  `text-neutral-500` in dark mode, since it's only 4.2:1 on the dark
  background. Red/rose text needs a `dark:` 400 shade too. Avoid
  `text-neutral-400` for words on a light background (2.5:1).
- **Every control has a name.** Inputs get a `<label>` or `aria-label`;
  icon-only buttons get `aria-label`. If a control shows text, its
  accessible name must contain that text.
- **Pick from many with `PersonPicker`**, an ARIA combobox (arrows, Enter,
  Escape, Backspace removes the last pick), not a long `<select>`.
- **Each page has one `<h1>`** (visually hidden is fine), and each `<nav>`
  has its own `aria-label`.
- **Keyboard focus** shows a blue ring (`:focus-visible` in `globals.css`);
  don't remove outlines without a visible replacement. "Skip to content" is
  the first tab stop and jumps to `<main id="main">`.
- **Reduced motion.** With the system setting on, transitions and
  animations are cut to nothing and scrolling jumps instead of gliding.
- **Status dots** (`HealthDot`) are `role="img"` with a label, so colour isn't
  the only signal.
