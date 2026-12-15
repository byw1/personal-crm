/** What an undoable server action returns to the page, which shows it as a toast. */
export interface UndoResult {
  message: string;
  /** Token for `undoAction`, or null when there's nothing to undo. */
  undo: string | null;
}
