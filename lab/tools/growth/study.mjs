export class GrowthStudy {
  constructor(data) {
    this.data = data;
    this.index = 0;
    this.playing = false;
    this.selection = data.focusId;
    this.snapshot = null;
  }

  get frame() { return this.data.frames[this.index]; }

  play() {
    this.snapshot = null;
    this.playing = true;
  }

  pause() { this.playing = false; }

  seek(index) {
    if (this.snapshot || !Number.isInteger(index) || index < 0 || index >= this.data.frames.length) return false;
    this.index = index;
    return true;
  }

  pick(id) {
    if (this.frame.cells.some(([cell]) => cell === id)) this.selection = id;
  }

  openSnapshot() {
    if (this.playing || this.snapshot) return false;
    if (!this.frame.cells.some(([id]) => id === this.selection)) this.selection = this.frame.cells[0][0];
    this.snapshot = { target: this.selection, cells: this.frame.cells, view: "edited" };
    return true;
  }

  closeSnapshot() { this.snapshot = null; }

  canMove(id) {
    return !this.playing && this.snapshot?.view === "edited" && this.frame.cells.some(([cell]) => cell === id);
  }

  positionsWithMove(id, position) {
    return this.frame.cells.map((row) => row[0] === id ? [id, ...position, row[4]] : row);
  }

  move(id, position) {
    if (!this.canMove(id) || position.length !== 3 || !position.every(Number.isFinite)) return false;
    this.snapshot.target = this.selection = id;
    this.snapshot.cells = this.positionsWithMove(id, position);
    return true;
  }

  resetSnapshot() {
    if (this.snapshot) this.snapshot.cells = this.frame.cells;
  }
}
