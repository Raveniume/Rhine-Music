/** One scroll surface for the full playlist; only nearby rows own DOM nodes. */
export class MusicPlaylistList {
  private frame = 0;
  private start = -1;
  private end = -1;
  private revision = -1;
  private count = -1;
  private rows = new Map<number, { element: HTMLDivElement; html: string }>();
  private resize: ResizeObserver;
  private readonly rowHeight = 52;
  constructor(private scroller: HTMLElement, private list: HTMLElement,
    private options: { count: () => number; revision: () => number;
      row: (position: number) => string; load: (first: number, last: number) => void;
      changed: () => void }) {
    list.classList.add('playlist-continuous-list');
    scroller.addEventListener('scroll', this.schedule, { passive: true });
    this.resize = new ResizeObserver(this.schedule); this.resize.observe(scroller);
    this.render();
  }
  private schedule = () => { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); }); };
  render() {
    const count = this.options.count();
    if (count !== this.count) {
      this.list.style.height = `${count * this.rowHeight}px`;
      this.count = count;
    }
    const top = this.list.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
    const first = Math.max(0, Math.floor(-top / this.rowHeight) - 4);
    const start = Math.min(first, Math.max(0, count - 1));
    const end = Math.min(count, start + Math.ceil(this.scroller.clientHeight / this.rowHeight) + 9);
    const revision = this.options.revision();
    if (start !== this.start || end !== this.end || revision !== this.revision) {
      // Keep overlapping buttons and decoded artwork in place. A page arriving
      // may change placeholders but must not destroy focus on an unchanged row.
      let changed = false;
      if (!count) {
        this.list.innerHTML = '<p>这个歌单还没有歌曲。</p>';
        this.rows.clear();
        changed = true;
      } else {
        if (!this.rows.size) this.list.replaceChildren();
        for (const [index, row] of this.rows) {
          if (index >= start && index < end) continue;
          row.element.remove();
          this.rows.delete(index);
          changed = true;
        }
        // Insert backwards to keep DOM and keyboard order identical on scroll up.
        let before: HTMLDivElement | null = null;
        for (let index = end - 1; index >= start; index--) {
          let row = this.rows.get(index);
          if (!row) {
            const element = document.createElement('div');
            element.className = 'playlist-continuous-row';
            element.style.top = `${index * this.rowHeight}px`;
            row = { element, html: this.options.row(index) };
            element.innerHTML = row.html;
            this.list.insertBefore(element, before);
            this.rows.set(index, row);
            changed = true;
          } else if (revision !== this.revision) {
            const html = this.options.row(index);
            if (row.html !== html) {
              row.element.innerHTML = row.html = html;
              changed = true;
            }
          }
          before = row.element;
        }
      }
      this.start = start; this.end = end; this.revision = revision;
      if (changed) this.options.changed();
      if (end > start) this.options.load(start, end - 1);
    }
  }
  destroy() { cancelAnimationFrame(this.frame); this.resize.disconnect(); this.scroller.removeEventListener('scroll', this.schedule); this.rows.clear(); }
}
