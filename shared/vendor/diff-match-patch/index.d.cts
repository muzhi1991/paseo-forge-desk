// diff-match-patch 1.0.5, vendored for the Paseo client bundle.
type Edit = [-1 | 0 | 1, string];
declare class DiffMatchPatch {
  Diff_EditCost: number;
  Diff_Timeout: number;
  diff_main(before: string, after: string, checkLines: boolean): Edit[];
  diff_cleanupSemantic(edits: Edit[]): void;
  diff_cleanupEfficiency(edits: Edit[]): void;
}
export = DiffMatchPatch;
