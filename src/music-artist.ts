import { escapeHtml as esc } from './html';
import { fetchOnline } from './online-debug';
import { musicPlatforms } from './music-platform';
import { MusicPlaylistList } from './music-playlist-list';
import type { MusicAlbum, MusicTrack } from './music-types';
import type { PlaybackOrigin } from './playback-queue';
import './music-artist.css';

type Artist = Extract<PlaybackOrigin, {type:'artist'}>;

function names(text: string) {
  return text.split(/\s+\/\s+|、/).map(name => name.trim()).filter(Boolean);
}

export function artistLinks(text: string, track?: MusicTrack) {
  const source = track?.onlineSource;
  const credits = source?.artists?.length && text === track?.artist ? source.artists : names(text).map(name => ({name,id:undefined}));
  return credits.map(({name,id}) => {
    if (['未知歌手','未知艺术家','Various Artists'].includes(name)) return esc(name);
    return `<button type="button" class="artist-link" data-artist="${esc(name)}" data-artist-id="${esc(id ?? '')}" aria-label="查看${esc(name)}的歌曲">${esc(name)}</button>`;
  }).join(' / ');
}

function matches(track: MusicTrack, name: string) {
  const credits = track.onlineSource?.artists?.map(item => item.name) ?? names(track.artist);
  return credits.some(credit => credit.toLowerCase() === name.toLowerCase());
}

interface Page { tracks: MusicTrack[]; hasMore: boolean; total: number; limit: number }

export class ArtistSongs {
  readonly artist: Artist;
  readonly tracks: MusicTrack[] = [];
  private readonly ids = new Set<string>();
  private offset = 0;
  private more = true;
  private total = 0;
  private scroll = 0;
  private controller?: AbortController;
  private list?: MusicPlaylistList;
  private body?: HTMLElement;
  private error = '';
  private activeId = '';
  private revision = 0;
  private get byId() { return this.artist.provider === 'netease' && !!this.artist.id; }

  constructor(artist: Artist, albums: readonly MusicAlbum[]) {
    this.artist = artist;
    if (!artist.provider) {
      for (const album of albums) for (const track of album.tracks) {
        if (matches(track, artist.name) || names(album.artist).includes(artist.name)) this.append(track);
      }
      this.total = this.tracks.length;
      this.more = false;
    }
  }
  private append(track: MusicTrack) {
    if (this.ids.has(track.id)) return;
    this.ids.add(track.id);
    this.tracks.push({...track,queueOrigin:this.artist});
  }
  private pending?: Promise<void>;
  async continueAfter(trackId: string) {
    const index = this.tracks.findIndex(track => track.id === trackId);
    if (index < 0) return;
    if (index + 1 === this.tracks.length && this.more) await this.next();
    const track = this.tracks[index+1];
    if (track) return { id: track.id, queue: this.tracks };
    if (this.error) throw Error(this.error);
  }
  private next() {
    if (this.pending) return this.pending;
    const request = this.fetchPage().finally(() => {
      if (this.pending === request) this.pending = undefined;
    });
    return this.pending = request;
  }
  private async fetchPage() {
    const {provider, name, id} = this.artist;
    if (!provider || !this.more || this.controller) return;
    this.error = '';
    const controller = this.controller = new AbortController();
    this.status();
    const endpoint = this.byId ? `artists/${encodeURIComponent(id!)}/songs?` : `search?q=${encodeURIComponent(name)}&`;
    try {
      const response = await fetchOnline(provider, this.byId ? 'artistSongs' : 'search',
        `/api/online/${provider}/${endpoint}offset=${this.offset}`, {signal:controller.signal});
      const data = await response.json() as Page & {error?: string};
      if (this.controller !== controller) return;
      if (!response.ok || !Array.isArray(data.tracks) || !(data.limit > 0)) throw Error(data.error || '暂时无法读取歌曲');
      for (const track of data.tracks) if (this.byId || matches(track, name)) this.append(track);
      this.offset += data.limit;
      this.more = data.hasMore && this.offset <= (this.byId ? 100000 : 1000);
      this.total = this.byId ? data.total : this.tracks.length;
      this.revision++;
      this.list?.render();
    } catch (error) {
      if (!controller.signal.aborted) this.error = error instanceof Error ? error.message : '暂时无法读取歌曲';
    } finally {
      if (controller === this.controller) { this.controller = undefined; this.status(); }
    }
  }
  private status() {
    if (!this.body) return;
    const status = this.body.querySelector<HTMLElement>('[role=status]')!;
    const more = this.body.querySelector<HTMLButtonElement>('[data-artist-more]')!;
    const count = this.body.querySelector<HTMLElement>('.artist-count')!;
    count.textContent = this.total ? `${this.total} 首${!this.byId && this.more ? '已载入' : ''}` : '';
    status.textContent = this.error || (this.controller ? '正在加载…' : !this.tracks.length ? '暂无歌曲' : '');
    more.hidden = !this.more || !!this.controller;
    more.textContent = this.error ? '重试' : '加载更多';
  }
  private row(index: number, time: (seconds:number) => string) {
    const track = this.tracks[index], source = track.onlineSource;
    const cover = source?.coverUrl ? `<img src="${esc(source.coverUrl)}" alt="" decoding="async" loading="lazy" referrerpolicy="no-referrer">` : '';
    return `<button class="artist-song" data-artist-index="${index}" aria-current="${this.activeId === track.id}">
      <span>${String(index+1).padStart(2,'0')}</span>${cover}
      <span><strong>${esc(track.title)}</strong><small>${esc(track.artist)}${source?.albumTitle ? ' · ' + esc(source.albumTitle) : ''}</small></span>
      <span>${time(track.duration)}</span></button>`;
  }
  mount(body: HTMLElement, current: string, time: (seconds:number) => string, play: (index:number) => void) {
    this.body = body;
    this.activeId = current;
    const platform = this.artist.provider ? musicPlatforms[this.artist.provider] : '本地音乐';
    body.innerHTML = `<div class="artist-meta"><span>${platform} / 歌手</span><span class="artist-count"></span></div>
      <h2 id="music-panel-title">${esc(this.artist.name)}</h2>
      <div class="artist-scroll"><div class="artist-tracks"></div>
      <div class="artist-status"><span role="status"></span><button data-artist-more hidden>加载更多</button></div></div>`;
    const scroll = body.querySelector<HTMLElement>('.artist-scroll')!;
    this.list = new MusicPlaylistList(scroll,body.querySelector('.artist-tracks')!, {
      count: () => this.tracks.length, revision: () => this.revision,
      row: index => this.row(index,time), changed: () => {},
      load: (_first,last) => { if (last >= this.tracks.length - 1 && !this.error && !this.controller && this.tracks.length) void this.next(); },
    });
    scroll.scrollTop = this.scroll;
    this.list.render();
    body.addEventListener('click',event => {
      const button = (event.target as Element).closest('button');
      if (button?.hasAttribute('data-artist-more')) void this.next();
      if (button?.dataset.artistIndex !== undefined) play(Number(button.dataset.artistIndex));
    });
    this.status();
    if (!this.tracks.length) void this.next();
  }
  setCurrent(id: string) {
    if (this.activeId === id || !this.body) return;
    this.activeId = id;
    for (const button of this.body.querySelectorAll<HTMLButtonElement>('[data-artist-index]')) {
      button.setAttribute('aria-current', String(this.tracks[Number(button.dataset.artistIndex)]?.id === id));
    }
  }
  unmount() {
    if (this.body) this.scroll = this.body.querySelector('.artist-scroll')!.scrollTop;
    this.controller?.abort();
    this.pending = undefined;
    this.controller = undefined;
    this.list?.destroy();
    this.list = undefined;
    this.body = undefined;
  }
}
