        // === VAULT SEGMENTED ATLAS ===
    function switchVaultSubtab(tab) {
      currentVaultSubtab = tab || 'collections';
      ['collections', 'rooms', 'eras', 'visuals', 'artists'].forEach(t => {
        const btn = document.getElementById(`vault-tab-${t}`);
        const panel = document.getElementById(`vault-panel-${t}`);
        const isAct = t === currentVaultSubtab;
        if (btn) { btn.classList.toggle('active', isAct); btn.setAttribute('aria-selected', isAct ? 'true' : 'false'); }
        if (panel) panel.classList.toggle('hidden', !isAct);
      });
      if (currentVaultSubtab === 'collections') renderCollectionsGrid();
      else if (currentVaultSubtab === 'rooms') renderVaultRooms(activeVaultRoomFilter);
      else if (currentVaultSubtab === 'eras') renderVaultEras();
      else if (currentVaultSubtab === 'visuals') renderVaultVisuals(false);
      else if (currentVaultSubtab === 'artists') renderVaultArtists(document.getElementById('vault-artist-filter')?.value || '');
      scheduleLucideIcons();
    }

    let vaultVisualFilter = 'all';
    let vaultVisualGenre = 'all';
    let vaultVisualPageLimit = 24;
    let vaultVisualFiltered = [];

    function setVaultVisualFilter(mode) {
      vaultVisualFilter = mode || 'all';
      ['all', 'live', 'videos'].forEach(k => {
        const b = document.getElementById(`vault-vis-tab-${k}`);
        if (b) b.classList.toggle('active', vaultVisualFilter === k);
      });
      renderVaultVisuals(true);
    }

    function setVaultVisualGenre(g) {
      vaultVisualGenre = g ? decodeURIComponent(g) : 'all';
      renderVaultVisuals(true);
    }

    function loadMoreVaultVisuals() {
      vaultVisualPageLimit += 24;
      renderVaultVisuals(false);
    }

    function playVaultVisualQueue(startIdx = 0, shuffleStart = false) {
      if (!vaultVisualFiltered.length) return;
      if (shuffleStart) {
        cinemaShuffle = true;
        currentCinemaList = [...vaultVisualFiltered].sort(() => Math.random() - 0.5);
        openCinemaModal(0);
      } else {
        currentCinemaList = vaultVisualFiltered;
        openCinemaModal(startIdx);
      }
    }

    async function renderVaultVisuals(resetLimit = false) {
      const grid = document.getElementById('vault-visuals-grid');
      const meta = document.getElementById('vault-visuals-meta');
      const moreWrap = document.getElementById('vault-visuals-more-wrap');
      const genreBar = document.getElementById('vault-visual-genres');
      if (!grid) return;
      if (resetLimit) vaultVisualPageLimit = 24;
      const data = await ensureVisualsLoaded();
      const liveArr = data.live || [];
      const vidArr = data.videos || [];
      const bAll = document.getElementById('vault-vis-tab-all');
      const bLive = document.getElementById('vault-vis-tab-live');
      const bVid = document.getElementById('vault-vis-tab-videos');
      if (bAll) bAll.textContent = `All (${liveArr.length + vidArr.length})`;
      if (bLive) bLive.textContent = `Live (${liveArr.length})`;
      if (bVid) bVid.textContent = `Music Videos (${vidArr.length})`;

      let basePool = vaultVisualFilter === 'live' ? liveArr : vaultVisualFilter === 'videos' ? vidArr : [...liveArr, ...vidArr];

      if (genreBar) {
        const gCounts = {};
        basePool.forEach(v => { const g = v.g || 'Indie & Alt'; gCounts[g] = (gCounts[g] || 0) + 1; });
        const ordered = ['Indie & Alt', 'Hip-Hop & R&B', 'Pop & Electronic', 'Rock & Metal', 'Jazz, Soul & Folk'].filter(g => gCounts[g] > 0);
        const pills = [{ k: 'all', label: 'All Genres' }, ...ordered.map(g => ({ k: g, label: `${g} (${gCounts[g]})` }))];
        genreBar.innerHTML = pills.map(p => `<button type="button" onclick="setVaultVisualGenre('${safeEnc(p.k)}')" class="stage-pill ${vaultVisualGenre === p.k ? 'active' : ''}">${escHtml(p.label)}</button>`).join('');
      }

      let pool = vaultVisualGenre === 'all' ? basePool : basePool.filter(v => (v.g || 'Indie & Alt') === vaultVisualGenre);
      const q = (document.getElementById('vault-visual-search')?.value || '').trim().toLowerCase();
      if (q) {
        pool = pool.filter(v => (v.t || '').toLowerCase().includes(q) || (v.c || '').toLowerCase().includes(q));
      }
      vaultVisualFiltered = pool;
      const shown = pool.slice(0, vaultVisualPageLimit);
      if (meta) meta.textContent = `Showing ${shown.length} of ${pool.length.toLocaleString()} curated screenings`;
      if (moreWrap) moreWrap.classList.toggle('hidden', shown.length >= pool.length);

      if (!shown.length) {
        grid.innerHTML = '<div class="col-span-full py-12 text-center text-sm text-slate-400">No screenings match your search.</div>';
        return;
      }
      grid.innerHTML = shown.map((v, i) => `
        <div onclick="playVaultVisualQueue(${i})" class="cinema-card group" style="flex:initial;width:100%;">
          <div class="cinema-thumb-wrap">
            <img loading="lazy" decoding="async" width="480" height="270" data-vid="${escHtml(v.id)}" src="https://i.ytimg.com/vi/${escHtml(v.id)}/hqdefault.jpg" onload="handleCinemaThumbLoad(this)" onerror="handleCinemaThumbError(this)" alt="${escHtml(v.t)}">
            <div class="cinema-vignette"></div>
            <div class="cover-top-bar">
              <span class="cover-count-pill" style="letter-spacing:0.12em;">${v.k === 'video' ? 'FILM' : 'LIVE'}</span>
              ${v.d ? `<span class="cover-count-pill">${escHtml(v.d)}</span>` : ''}
            </div>
            <div class="cinema-play-circle" aria-hidden="true">
              <i data-lucide="play" class="w-4 h-4 fill-current ml-0.5"></i>
            </div>
          </div>
          <div class="px-0.5 min-w-0">
            <div class="room-card-title group-hover:text-amber-300 transition-colors">${escHtml(v.t)}</div>
          </div>
        </div>
      `).join('');
      scheduleLucideIcons();
    }

    function renderVaultRooms(filterKey = 'all') {
      activeVaultRoomFilter = filterKey || 'all';
      const filtersEl = document.getElementById('vault-room-filters');
      const gridEl = document.getElementById('vault-rooms-grid');
      if (!gridEl) return;

      const visRooms = visiblePlaylists(Object.keys(plConfig)).filter(p => !isHighlightPl(p) && (catalog.playlists[p] || 0) > 0);
      if (filtersEl) {
        const persianCount = visRooms.filter(isPersianPlaylistName).length;
        const chips = [
          { key: 'all', label: `All (${visRooms.length})` },
          ...Object.keys(COLLECTIONS).map(c => ({ key: c, label: c.replace(/^The /, '') })),
          ...(persianCount ? [{ key: 'persian', label: `Persian (${persianCount})` }] : [])
        ];
        filtersEl.innerHTML = chips.map(ch => `
          <button type="button" onclick="renderVaultRooms('${safeEnc(ch.key)}')" class="stage-pill ${activeVaultRoomFilter === ch.key ? 'active' : ''}">${escHtml(ch.label)}</button>
        `).join('');
      }

      let filtered = visRooms;
      if (activeVaultRoomFilter === 'persian') {
        filtered = visRooms.filter(isPersianPlaylistName);
      } else if (activeVaultRoomFilter !== 'all' && COLLECTIONS[activeVaultRoomFilter]) {
        const set = new Set(COLLECTIONS[activeVaultRoomFilter].playlists || []);
        filtered = visRooms.filter(p => set.has(p));
      }

      gridEl.innerHTML = filtered.map(pl => {
        const cover = getPlaylistCoverThumb(pl);
        const fullCover = getPlaylistCover(pl);
        const count = catalog.playlists[pl] || 0;
        return `
          <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" aria-label="${escHtml(pl)} (${count} tracks)" class="vault-room-card group">
            <div class="room-art-wrap">
              <img loading="lazy" decoding="async" width="400" height="400" src="${cover}" onerror="if(!this.dataset.triedJpg){this.dataset.triedJpg='1';this.src='${fullCover}';return;}handleCoverFallback(this, '${safeEnc(pl)}')" alt="${escHtml(pl)}">
              <button type="button" onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" aria-label="Play ${escHtml(pl)}" style="--card-accent:${getPlaylistAccent(pl)}" class="card-hover-play">
                <i data-lucide="play" class="w-5 h-5 fill-current ml-0.5" aria-hidden="true"></i>
              </button>
            </div>
            ${getRoomCaptionHtml(pl, count, 2)}
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    function renderVaultEras() {
      const gridEl = document.getElementById('vault-eras-grid');
      if (!gridEl) return;
      const eras = visiblePlaylists(Object.keys(plConfig))
        .filter(p => isHighlightPl(p) && (catalog.playlists[p] || 0) > 0)
        .sort((a, b) => highlightSortKey(b) - highlightSortKey(a));
      gridEl.innerHTML = eras.map(pl => {
        const cover = getPlaylistCoverThumb(pl);
        const fullCover = getPlaylistCover(pl);
        const count = catalog.playlists[pl] || 0;
        return `
          <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" aria-label="${escHtml(pl)} (${count} tracks)" class="vault-room-card group">
            <div class="room-art-wrap">
              <img loading="lazy" decoding="async" width="400" height="400" src="${cover}" onerror="if(!this.dataset.triedJpg){this.dataset.triedJpg='1';this.src='${fullCover}';return;}handleCoverFallback(this, '${safeEnc(pl)}')" alt="${escHtml(pl)}">
              <button type="button" onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" aria-label="Play ${escHtml(pl)}" style="--card-accent:${getPlaylistAccent(pl)}" class="card-hover-play">
                <i data-lucide="play" class="w-5 h-5 fill-current ml-0.5" aria-hidden="true"></i>
              </button>
            </div>
            ${getRoomCaptionHtml(pl, count, 1)}
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    let vaultArtistSort = 'count';
    let vaultArtistLimit = 80;
    function clearVaultArtistFilter() {
      const inp = document.getElementById('vault-artist-filter');
      if (inp) { inp.value = ''; inp.focus(); }
      vaultArtistLimit = 80;
      renderVaultArtists('');
    }
    function setVaultArtistSort(mode) {
      vaultArtistSort = mode || 'count';
      vaultArtistLimit = 80;
      ['count', 'az', 'shuffle'].forEach(m => {
        const b = document.getElementById(`vault-art-sort-${m}`);
        if (b) b.classList.toggle('active', vaultArtistSort === m);
      });
      renderVaultArtists(document.getElementById('vault-artist-filter')?.value || '');
    }
    function loadMoreVaultArtists() {
      vaultArtistLimit += 80;
      renderVaultArtists(document.getElementById('vault-artist-filter')?.value || '', true);
    }
    function renderVaultArtists(query = '', keepLimit = false) {
      const gridEl = document.getElementById('vault-artists-grid');
      const metaEl = document.getElementById('vault-artists-meta');
      const clearBtn = document.getElementById('vault-artist-clear');
      if (!gridEl) return;
      if (!keepLimit) vaultArtistLimit = 80;
      const q = foldSearchText(query);
      if (clearBtn) clearBtn.classList.toggle('hidden', !q);
      let list = q ? allArtists.filter(a => foldSearchText(a.name).includes(q)) : [...allArtists];
      const totalMatched = list.length;
      if (vaultArtistSort === 'az') list.sort((a, b) => a.name.localeCompare(b.name));
      else if (vaultArtistSort === 'shuffle') {
        for (let i = list.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [list[i], list[j]] = [list[j], list[i]];
        }
      } else list.sort((a, b) => (b.count || 0) - (a.count || 0));
      const shown = list.slice(0, vaultArtistLimit);
      if (metaEl) {
        metaEl.textContent = totalMatched === 0
          ? ''
          : (totalMatched > shown.length ? `Showing ${shown.length.toLocaleString()} of ${totalMatched.toLocaleString()} artists` : `${totalMatched.toLocaleString()} artists`);
      }
      if (!shown.length) {
        gridEl.innerHTML = `<div class="col-span-full py-10 text-center text-xs text-slate-400">No artists matching "${escHtml(query)}".</div>`;
        return;
      }
      const moreBtn = totalMatched > shown.length
        ? `<div class="col-span-full pt-3 flex justify-center"><button type="button" onclick="loadMoreVaultArtists()" class="px-5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10 transition-colors">Load More Artists (${(totalMatched - shown.length).toLocaleString()} left)</button></div>`
        : '';
      gridEl.innerHTML = shown.map(art => {
        const img = art.img || getArtistImage(art.name);
        return `
          <div onclick="navigateTo('artist', '${safeEnc(art.name)}')" class="group flex flex-col items-center text-center cursor-pointer gap-2 p-2 rounded-2xl hover:bg-white/[0.04] transition-colors">
            <div class="w-20 h-20 rounded-full overflow-hidden bg-brand-700 border border-white/10 soft-shadow group-hover:scale-105 transition-transform">
              <img decoding="async" src="${img}" loading="lazy" alt="${escHtml(art.name)}" onerror="this.onerror=null; this.src=getArtistAvatarFallback('${safeEnc(art.name)}');" class="w-full h-full object-cover">
            </div>
            <div class="min-w-0 w-full">
              <div class="text-xs font-semibold text-slate-200 group-hover:text-white truncate">${escHtml(art.name)}</div>
              <div class="text-[10px] text-brand-muted">${formatTrackCount(art.count)}</div>
            </div>
          </div>
        `;
      }).join('') + moreBtn;
    }


    function renderHome() {
      updateLiveCatalogCounts();
      renderHomeQuickGrid();
      renderHomeStage();
      renderDailyPressing();
      renderStageFreshDrops(false);
      scheduleHomeCinemaLoad();
      if (!unmarkedTrack) drawUnmarkedPressing(false);

      const allPls = visiblePlaylists(Object.keys(plConfig));
      const roomCount = allPls.filter(pl => !isHighlightPl(pl) && (catalog.playlists[pl] || 0) > 0).length;
      const allRoomsLbl = document.getElementById('home-all-rooms-link-label');
      if (allRoomsLbl) allRoomsLbl.textContent = `All ${roomCount} Rooms`;

      const highlightPls = allPls.filter(isHighlightPl).sort((a, b) => highlightSortKey(b) - highlightSortKey(a));
      const hlSec = document.getElementById('home-highlights-section');
      if (hlSec) {
        if (SHOW_YEARLY_HIGHLIGHTS && highlightPls.length > 0) {
          hlSec.classList.remove('hidden');
          const strip = document.getElementById('home-highlights-strip');
          if (strip) {
            strip.innerHTML = highlightPls.map(pl => {
              const cover = getPlaylistCoverThumb(pl);
              const fullCover = getPlaylistCover(pl);
              const count = catalog.playlists[pl] || 0;
              return `
                <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" aria-label="${escHtml(pl)} (${count} tracks)" class="era-strip-card group">
                  <div class="room-art-wrap">
                    <img loading="lazy" decoding="async" width="400" height="400" src="${cover}" onerror="if(!this.dataset.triedJpg){this.dataset.triedJpg='1';this.src='${fullCover}';return;}handleCoverFallback(this, '${safeEnc(pl)}')" alt="${escHtml(pl)}">
                    <button type="button" onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" aria-label="Play ${escHtml(pl)}" style="--card-accent:${getPlaylistAccent(pl)}" class="card-hover-play">
                      <i data-lucide="play" class="w-5 h-5 fill-current ml-0.5" aria-hidden="true"></i>
                    </button>
                  </div>
                  ${getRoomCaptionHtml(pl, count, 1)}
                </div>
              `;
            }).join('');
            if (!strip.dataset.dragBound) {
              strip.dataset.dragBound = '1';
              enableHorizontalDragScroll(strip);
            }
          }
        } else {
          hlSec.classList.add('hidden');
        }
      }
      scheduleLucideIcons();
    }

    function renderExploreGenres() {
      const container = document.getElementById('explore-genres-grid');
      if (!container) return;

      const genreAccents = {
        'Indie Rock': '#f59e0b',
        'Alternative': '#8b5cf6',
        'Electronic': '#06b6d4',
        'Post-Rock & Ambient': '#6366f1',
        'Folk & Acoustic': '#eab308',
        'Jazz & Blues': '#38bdf8',
        'R&B & Soul': '#ec4899',
        'Hip-Hop': '#f43f5e',
        'Hip-Hop Hustle': '#f43f5e',
        'Metal & Heavy': '#ef4444',
        'Progressive Rock': '#a855f7',
        'Art Pop & Experimental': '#d946ef',
        'Psychedelic': '#2dd4bf',
        'Neo-Classical': '#60a5fa',
        'Soundtracks': '#94a3b8'
      };

      container.innerHTML = Object.entries(catalog.genres).map(([gName, info]) => {
        const count = allTracks.filter(t => !t.hidden && t.genres && t.genres.includes(gName)).length || info.count || 0;
        const gTrack = allTracks.find(t => t.genres && t.genres.includes(gName) && t.playlists && t.playlists.length);
        const fallbackPl = (gTrack && gTrack.playlists && gTrack.playlists[0]) ? getPlaylistCover(gTrack.playlists[0]) : '/assets/covers/melancholic_muses.jpg';
        const gCover = (gTrack && gTrack.cover_url && gTrack.cover_url.startsWith('http')) ? gTrack.cover_url : fallbackPl;
        const grad = info.gradient || 'from-slate-800 to-brand-900';
        const accent = genreAccents[gName] || '#f59e0b';
        const vibeSub = (info.desc || '').replace(/^Curated tracks representing the essence of [^.]+\.\s*/i, '').trim() || 'Curated sonic movement';

        return `
          <div onclick="navigateTo('genre', '${safeEnc(gName)}')" class="group cursor-pointer relative overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-4 h-36 sm:h-40 bg-[#0b0d14] border border-white/10 hover:border-white/25 transition-all duration-300 flex flex-col justify-between soft-shadow hover:shadow-2xl hover:-translate-y-0.5">
            <!-- Bespoke Sonic Spectrum Backdrop -->
            <div class="absolute inset-0 z-0 overflow-hidden pointer-events-none">
              <img loading="lazy" src="${fallbackPl}" alt="${escHtml(gName)}" decoding="async" class="w-full h-full object-cover opacity-30 group-hover:opacity-45 group-hover:scale-110 transition-all duration-700 filter blur-[10px] scale-125">
              <!-- Ambient Radial Rim Light -->
              <div class="absolute -right-8 -top-8 w-36 h-36 rounded-full blur-2xl opacity-35 group-hover:opacity-55 transition-opacity duration-500" style="background: ${accent};"></div>
              <!-- Signature Concentric Vinyl Groove Rings -->
              <div class="absolute -right-10 -bottom-10 w-36 h-36 rounded-full border border-white/[0.07] group-hover:scale-105 transition-transform duration-700"></div>
              <div class="absolute -right-5 -bottom-5 w-24 h-24 rounded-full border border-white/[0.08] group-hover:scale-110 transition-transform duration-700"></div>
              <!-- Deep Editorial Scrim -->
              <div class="absolute inset-0 bg-gradient-to-t from-[#07080c] via-[#07080c]/75 to-black/35"></div>
              <div class="absolute inset-0 bg-gradient-to-br ${grad} opacity-25 mix-blend-screen"></div>
            </div>

            <!-- Top Row: Live Count Pill + Kinetic Arrow -->
            <div class="relative z-10 flex items-center justify-between gap-2">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-[10px] font-mono font-bold text-slate-200 shadow-sm">
                <span class="w-1.5 h-1.5 rounded-full" style="background-color: ${accent}; box-shadow: 0 0 8px ${accent};"></span>
                <span>${count} drops</span>
              </span>
              <div class="w-7 h-7 rounded-full bg-white/[0.08] group-hover:bg-white text-slate-300 group-hover:text-black flex items-center justify-center transition-all duration-300 border border-white/10">
                <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"></i>
              </div>
            </div>

            <!-- Bottom Row: Crisp Title + Vibe Micro-Description -->
            <div class="relative z-10 space-y-0.5 min-w-0">
              <div class="w-6 h-0.5 rounded-full mb-1.5 transition-all duration-300 group-hover:w-10" style="background-color: ${accent};"></div>
              <h3 class="text-sm sm:text-base font-black text-white tracking-tight group-hover:text-amber-200 transition-colors line-clamp-1 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]">${escHtml(gName)}</h3>
              <p class="text-[10px] text-slate-300/75 line-clamp-1 leading-snug">${escHtml(vibeSub)}</p>
            </div>
          </div>
        `;
      }).join('');

      scheduleLucideIcons();
    }

    const exSearchInput = document.getElementById('explore-search-input');
    const exClearBtn = document.getElementById('explore-clear-btn');
    let searchIndexBuiltFor = 0;
    let searchDebounceTimer = null;

    const PERSIAN_SEARCH_ALIASES = {
      'سیاوش قمیشی': 'siavash ghomayshi', 'قمیشی': 'ghomayshi', 'ghomeishi': 'ghomayshi',
      'شجریان': 'shajarian', 'شاهین نجفی': 'shahin najafi', 'شاهین': 'shahin najafi',
      'هیچکس': 'hichkas', 'فدایی': 'fadaei', 'بهرام': 'bahram', 'سورنا': 'sorena',
      'توماج': 'toomaj', 'گوگوش': 'googoosh', 'ابی': 'ebi', 'داریوش': 'dariush',
      'فرهاد': 'farhad', 'فریدون فروغی': 'foroughi', 'یاس': 'yas', 'شایع': 'shayea',
      'پیشرو': 'pishro', 'محسن نامجو': 'mohsen namjoo', 'نامجو': 'namjoo',
      'چارتار': 'chaartaar', 'دال': 'daal', 'کینگ رام': 'king raam',
      'رادیو تهران': 'radio tehran', 'رپ فارسی': 'persian rap',
      'کلاسیک فارسی': 'persian classics', 'ایندی فارسی': 'persian indie'
    };

    function foldSearchText(s) {
      if (!s) return '';
      return String(s)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[Ӧӧ]/g, 'o')
        .replace(/[يی]/g, 'ی')
        .replace(/[كک]/g, 'ک')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/‌/g, ' ')
        .replace(/['’`]/g, '')
        .toLowerCase()
        .trim();
    }

    function expandSearchQuery(qFolded) {
      if (!qFolded) return qFolded;
      if (PERSIAN_SEARCH_ALIASES[qFolded]) return PERSIAN_SEARCH_ALIASES[qFolded];
      for (const [k, v] of Object.entries(PERSIAN_SEARCH_ALIASES)) {
        if (qFolded.includes(k)) return qFolded.replace(k, v);
      }
      return qFolded;
    }

    function levenshteinDist(a, b) {
      if (!a || !b) return 99;
      if (Math.abs(a.length - b.length) > 2) return 3;
      const m = a.length, n = b.length;
      let prev = Array.from({ length: n + 1 }, (_, j) => j);
      for (let i = 1; i <= m; i++) {
        const cur = [i];
        let rowMin = i;
        for (let j = 1; j <= n; j++) {
          const cost = a[i - 1] === b[j - 1] ? 0 : 1;
          const val = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
          cur.push(val);
          if (val < rowMin) rowMin = val;
        }
        if (rowMin > 2) return 3;
        prev = cur;
      }
      return prev[n];
    }

    function findFuzzySuggestions(qFolded) {
      if (!qFolded || qFolded.length < 3) return [];
      const scored = [];
      const seen = new Set();
      for (const a of allArtists) {
        const fa = foldSearchText(a.name);
        const d = levenshteinDist(qFolded, fa);
        if (d <= 2 && !seen.has(a.name)) {
          seen.add(a.name);
          scored.push({ label: a.name, d, weight: a.count || 1 });
        }
      }
      for (const pl of visiblePlaylists(Object.keys(plConfig))) {
        const fp = foldSearchText(pl);
        const d = levenshteinDist(qFolded, fp);
        if (d <= 2 && !seen.has(pl)) {
          seen.add(pl);
          scored.push({ label: pl, d, weight: 50 });
        }
      }
      scored.sort((a, b) => a.d - b.d || b.weight - a.weight);
      return scored.slice(0, 4).map(x => x.label);
    }

    let recentSearches = [];
    try {
      const rawRs = JSON.parse(localStorage.getItem('songdrop_recent_searches') || '[]');
      if (Array.isArray(rawRs)) recentSearches = rawRs.slice(0, 6);
    } catch (e) {}

    function recordRecentSearch(raw) {
      const clean = (raw || '').trim();
      if (clean.length < 2) return;
      recentSearches = [clean, ...recentSearches.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try { localStorage.setItem('songdrop_recent_searches', JSON.stringify(recentSearches)); } catch (e) {}
      renderRecentSearchesBar();
    }

    function removeRecentSearch(val) {
      let decoded = val;
      try { decoded = decodeURIComponent(val); } catch (e) {}
      recentSearches = recentSearches.filter(x => x !== decoded);
      try { localStorage.setItem('songdrop_recent_searches', JSON.stringify(recentSearches)); } catch (e) {}
      renderRecentSearchesBar();
    }

    function renderRecentSearchesBar() {
      const bar = document.getElementById('explore-recent-searches');
      if (!bar) return;
      const hasQuery = Boolean(exSearchInput && exSearchInput.value.trim());
      if (hasQuery || !recentSearches.length) {
        bar.classList.add('hidden');
        return;
      }
      bar.innerHTML = `<span class="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex-shrink-0 mr-1">Recent</span>` +
        recentSearches.map(rs => `
          <span class="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[11px] text-slate-200 flex-shrink-0">
            <button type="button" onclick="setSearchQuery('${safeEnc(rs)}')" class="hover:text-amber-300 transition-colors">${escHtml(rs)}</button>
            <button type="button" onclick="removeRecentSearch('${safeEnc(rs)}')" aria-label="Remove" class="text-slate-500 hover:text-white"><i data-lucide="x" class="w-3 h-3"></i></button>
          </span>
        `).join('');
      bar.classList.remove('hidden');
      scheduleLucideIcons();
    }

    let searchRenderLimit = 80;
    let lastSearchMatchedTracks = [];
    let lastSearchVisuals = [];

    function openSearchVisual(idx) {
      if (!lastSearchVisuals || !lastSearchVisuals[idx]) return;
      currentCinemaList = lastSearchVisuals;
      activeCinemaTab = lastSearchVisuals[idx]._type === 'videos' ? 'videos' : 'live';
      openCinemaModal(idx);
    }

    function renderSearchTracksSlice() {
      const listEl = document.getElementById('explore-results-list');
      if (!listEl) return;
      const slice = lastSearchMatchedTracks.slice(0, searchRenderLimit);
      const moreBtn = lastSearchMatchedTracks.length > searchRenderLimit
        ? `<div class="pt-3 flex justify-center"><button type="button" onclick="searchRenderLimit += 80; renderSearchTracksSlice();" class="px-5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10 transition-colors">Show More (${lastSearchMatchedTracks.length - searchRenderLimit} remaining)</button></div>`
        : '';
      listEl.innerHTML = slice.map(t => renderTrackRow(t)).join('') + moreBtn;
      scheduleLucideIcons();
    }

    function ensureSearchIndex() {
      if (searchIndexBuiltFor === allTracks.length && allTracks[0] && allTracks[0]._s !== undefined) return;
      for (let i = 0; i < allTracks.length; i++) {
        const t = allTracks[i];
        t._ft = foldSearchText(t.title);
        t._fa = foldSearchText(t.artist);
        t._fb = foldSearchText(t.album);
        t._s = foldSearchText([
          t.title,
          t.artist,
          t.album,
          t.year || t.release_year,
          t.subfilter || t.sub_filter,
          ...(t.genres || []),
          ...(t.playlists || [])
        ].filter(Boolean).join(' '));
      }
      searchIndexBuiltFor = allTracks.length;
    }

    exSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && exSearchInput.value.trim().length >= 2) {
        recordRecentSearch(exSearchInput.value.trim());
      }
    });
    const exResultsEl = document.getElementById('explore-results-container');
    if (exResultsEl) {
      exResultsEl.addEventListener('click', (e) => {
        if (e.target.closest('button, [onclick], .track-row')) {
          const val = exSearchInput.value.trim();
          if (val.length >= 2) recordRecentSearch(val);
        }
      });
    }

    exSearchInput.addEventListener('input', (e) => {
      const rawQ = e.target.value.trim();
      const q = expandSearchQuery(foldSearchText(rawQ));
      exClearBtn.classList.toggle('hidden', !q);
      renderRecentSearchesBar();
      document.getElementById('explore-genres-container').classList.toggle('hidden', Boolean(q));
      document.getElementById('explore-results-container').classList.toggle('hidden', !q);
      clearTimeout(searchDebounceTimer);
      if (q) {
        searchDebounceTimer = setTimeout(async () => {
        searchRenderLimit = 80;
        const matchedPlaylists = visiblePlaylists(Object.keys(plConfig)).filter(pl => foldSearchText(pl).includes(q)).slice(0, 6);
        const matchedArtists = allArtists.filter(a => foldSearchText(a.name).includes(q)).slice(0, 6);

        const visData = await ensureVisualsLoaded();
        const allVis = [
          ...(visData.live || []).map(v => ({ ...v, _type: 'live' })),
          ...(visData.videos || []).map(v => ({ ...v, _type: 'videos' }))
        ];
        const tokens = q.split(/\s+/).filter(Boolean);
        lastSearchVisuals = allVis.filter(v => {
          const blob = foldSearchText(`${v.t || ''} ${v.c || ''} ${v.g || ''}`);
          return tokens.every(tok => blob.includes(tok));
        }).slice(0, 12);

        const entWrap = document.getElementById('explore-entities-wrap');
        let entHtml = '';
        if (matchedPlaylists.length > 0) {
          entHtml += `
            <div>
              <h4 class="text-[11px] font-bold uppercase tracking-wider text-brand-muted mb-2">Listening Rooms</h4>
              <div class="flex gap-2.5 overflow-x-auto pb-1 hide-scrollbar">
                ${matchedPlaylists.map(pl => `
                  <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" class="flex-shrink-0 flex items-center gap-2.5 p-2 pr-3.5 rounded-2xl glass-panel cursor-pointer hover:bg-brand-600 transition-colors max-w-[200px]">
                    <img decoding="async" loading="lazy" src="${getPlaylistCoverThumb(pl)}" class="w-10 h-10 rounded-xl object-cover flex-shrink-0">
                    <div class="min-w-0">
                      <div class="text-xs font-bold text-white truncate">${escHtml(pl)}</div>
                      <div class="text-[10px] text-brand-muted">${catalog.playlists[pl] || 0} tracks</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>`;
        }
        if (matchedArtists.length > 0) {
          entHtml += `
            <div>
              <h4 class="text-[11px] font-bold uppercase tracking-wider text-brand-muted mb-2">Artists</h4>
              <div class="flex gap-2.5 overflow-x-auto pb-1 hide-scrollbar">
                ${matchedArtists.map(a => `
                  <div onclick="navigateTo('artist', '${safeEnc(a.name)}')" class="flex-shrink-0 flex items-center gap-2.5 p-2 pr-3.5 rounded-2xl glass-panel cursor-pointer hover:bg-brand-600 transition-colors max-w-[200px]">
                    <img decoding="async" loading="lazy" src="${a.img || getArtistImage(a.name)}" class="w-10 h-10 rounded-full object-cover flex-shrink-0">
                    <div class="min-w-0">
                      <div class="text-xs font-bold text-white truncate">${escHtml(a.name)}</div>
                      <div class="text-[10px] text-brand-muted">${a.count} tracks</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>`;
        }
        if (lastSearchVisuals.length > 0) {
          entHtml += `
            <div>
              <h4 class="text-[11px] font-bold uppercase tracking-wider text-brand-muted mb-2">Screening Room Visuals (${lastSearchVisuals.length})</h4>
              <div class="flex gap-2.5 overflow-x-auto pb-1 hide-scrollbar">
                ${lastSearchVisuals.map((v, idx) => `
                  <div onclick="openSearchVisual(${idx})" class="flex-shrink-0 w-44 rounded-2xl overflow-hidden glass-panel cursor-pointer group">
                    <div class="relative aspect-video bg-black overflow-hidden">
                      <img loading="lazy" decoding="async" src="https://i.ytimg.com/vi/${escHtml(v.id)}/mqdefault.jpg" alt="${escHtml(v.t)}" class="w-full h-full object-cover group-hover:scale-105 transition-transform">
                      <span class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-amber-300 uppercase">${v._type === 'videos' ? 'FILM' : 'LIVE'}</span>
                    </div>
                    <div class="p-2">
                      <div class="text-[11px] font-bold text-white truncate">${escHtml(v.t)}</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>`;
        }
        entWrap.innerHTML = entHtml;
        entWrap.classList.toggle('hidden', !entHtml);

        ensureSearchIndex();
        const scored = [];
        for (let i = 0; i < allTracks.length; i++) {
          const t = allTracks[i];
          if (!isTrackVisible(t)) continue;
          if (!tokens.every(tok => t._s.includes(tok))) continue;
          let sc = 10;
          if (t._ft === q || t._fa === q) sc = 100;
          else if (t._ft.startsWith(q) || t._fa.startsWith(q)) sc = 75;
          else if (t._ft.includes(q) || t._fa.includes(q)) sc = 50;
          else if (t._fb.includes(q)) sc = 30;
          scored.push({ t, sc });
        }
        scored.sort((a, b) => b.sc - a.sc);
        const matched = scored.map(x => x.t);
        lastSearchMatchedTracks = matched;
        viewTracks = matched;
        const countEl = document.getElementById('explore-results-count');
        const listEl = document.getElementById('explore-results-list');
        countEl.textContent = `${matched.length} track matches`;
        if (matched.length === 0) {
          const fuzzy = findFuzzySuggestions(q);
          const fuzzyHtml = fuzzy.length
            ? `<div class="flex flex-wrap items-center justify-center gap-1.5 pt-1"><span class="text-[11px] text-amber-300 font-semibold">Did you mean:</span>${fuzzy.map(lbl => `<button onclick="setSearchQuery('${safeEnc(lbl)}')" class="px-3 py-1 rounded-full bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 text-xs font-bold border border-amber-400/30 transition-colors">${escHtml(lbl)}</button>`).join('')}</div>`
            : '';
          listEl.innerHTML = `
            <div class="py-14 text-center space-y-3">
              <div class="w-12 h-12 rounded-full bg-white/5 border border-white/10 text-slate-400 flex items-center justify-center mx-auto">
                <i data-lucide="search" class="w-5 h-5"></i>
              </div>
              <p class="text-xs text-brand-muted">No sonic matches found for "<span class="text-white font-medium">${escHtml(rawQ)}</span>"</p>
              ${fuzzyHtml}
              <div class="flex flex-wrap items-center justify-center gap-1.5 pt-2">
                <span class="text-[11px] text-slate-500">Try searching:</span>
                <button onclick="setSearchQuery('Björk')" class="px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-[11px] border border-white/5 transition-colors">Björk</button>
                <button onclick="setSearchQuery('Mazzy Star')" class="px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-[11px] border border-white/5 transition-colors">Mazzy Star</button>
                <button onclick="setSearchQuery('Slowcore')" class="px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-[11px] border border-white/5 transition-colors">Slowcore</button>
                <button onclick="setSearchQuery('2024')" class="px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-[11px] border border-white/5 transition-colors">2024</button>
              </div>
            </div>
          `;
          scheduleLucideIcons();
        } else {
          renderSearchTracksSlice();
        }
        }, 150);
      }
    });
    exClearBtn.addEventListener('click', () => {
      exSearchInput.value = '';
      exSearchInput.dispatchEvent(new Event('input'));
    });

    let userPlaylists = JSON.parse(localStorage.getItem('songdrop_user_playlists') || '[]');
    let savedCuratedPlaylists = [...new Set(JSON.parse(localStorage.getItem('songdrop_saved_playlists') || '[]').map(p => ({ 'Feel Peace': 'Quietude', 'Avant-Garde & Oddities': 'Strange Frequencies', 'Sonic Epics (7 Min+)': 'Grand Odysseys', 'Cover Versions': 'Reimagined', 'Soundtracks': 'Cinema & Scores' }[p] || p)))];

    function exportLibraryBackup() {
      haptic('light');
      const payload = {
        app: 'The Song Drop',
        version: 2,
        exportedAt: new Date().toISOString(),
        favorites,
        userPlaylists,
        savedCuratedPlaylists,
        followedArtists,
        recentTrackIds,
        tasteProfile,
        userProfile,
        userPrefs
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `the-song-drop-library-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Library & Passport backup exported (.json)');
    }

    function triggerLibraryRestore() {
      const inp = document.getElementById('lib-restore-input');
      if (inp) { inp.value = ''; inp.click(); }
    }

    function handleLibraryRestoreFile(input) {
      const file = input && input.files && input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result || '{}'));
          if (Array.isArray(data.favorites)) {
            favorites = [...new Set([...favorites, ...data.favorites])];
            localStorage.setItem('poabm_favorites', JSON.stringify(favorites));
          }
          if (Array.isArray(data.userPlaylists)) {
            const existingIds = new Set(userPlaylists.map(p => p.id));
            data.userPlaylists.forEach(p => { if (p && p.id && !existingIds.has(p.id)) userPlaylists.push(p); });
            saveUserPlaylists();
          }
          if (Array.isArray(data.savedCuratedPlaylists)) {
            savedCuratedPlaylists = [...new Set([...savedCuratedPlaylists, ...data.savedCuratedPlaylists.map(resolveRoomName)])];
            localStorage.setItem('songdrop_saved_playlists', JSON.stringify(savedCuratedPlaylists));
          }
          if (Array.isArray(data.followedArtists)) {
            followedArtists = [...new Set([...followedArtists, ...data.followedArtists])];
            localStorage.setItem('songdrop_followed_artists', JSON.stringify(followedArtists));
          }
          if (Array.isArray(data.recentTrackIds)) {
            recentTrackIds = [...new Set([...data.recentTrackIds, ...recentTrackIds])].slice(0, 100);
            localStorage.setItem('songdrop_recent_tracks', JSON.stringify(recentTrackIds));
          }
          if (data.tasteProfile && typeof data.tasteProfile === 'object') {
            tasteProfile = { ...tasteProfile, ...data.tasteProfile };
            saveTasteProfile();
          }
          if (data.userProfile && typeof data.userProfile === 'object') {
            userProfile = { ...userProfile, ...data.userProfile };
            localStorage.setItem('songdrop_profile_v1', JSON.stringify(userProfile));
            renderHeaderProfileAvatar();
          }
          if (data.userPrefs && typeof data.userPrefs === 'object') {
            userPrefs = { ...userPrefs, ...data.userPrefs };
            localStorage.setItem('songdrop_prefs_v1', JSON.stringify(userPrefs));
          }
          switchLibrarySubtab(currentLibTab);
          renderUserProfileSheet();
          showToast('Library & Passport restored');
        } catch (e) {
          showToast('Invalid backup file');
        }
      };
      reader.readAsText(file);
    }
    let followedArtists = JSON.parse(localStorage.getItem('songdrop_followed_artists') || '[]');
    let recentTrackIds = JSON.parse(localStorage.getItem('songdrop_recent_tracks') || '[]');
    let favSearchQuery = '';
    let favSortMode = 'recent';

    function saveUserPlaylists() {
      try { localStorage.setItem('songdrop_user_playlists', JSON.stringify(userPlaylists)); } catch(e) {}
    }

    function openInAppDialog({ title, bodyHtml, actionsHtml }) {
      const m = document.getElementById('inapp-dialog-modal');
      document.getElementById('inapp-dialog-title').textContent = title || '';
      document.getElementById('inapp-dialog-body').innerHTML = bodyHtml || '';
      document.getElementById('inapp-dialog-actions').innerHTML = actionsHtml || '';
      m.classList.remove('hidden');
      scheduleLucideIcons();
    }

    function closeInAppDialog() {
      const m = document.getElementById('inapp-dialog-modal');
      if (m) m.classList.add('hidden');
    }

    function toggleSavePlaylistToLibrary() {
      if (!currentPlaylistTarget) return;
      haptic('light');
      const idx = savedCuratedPlaylists.indexOf(currentPlaylistTarget);
      if (idx === -1) {
        savedCuratedPlaylists.unshift(currentPlaylistTarget);
        showToast(`Saved "${currentPlaylistTarget}" to Library`);
      } else {
        savedCuratedPlaylists.splice(idx, 1);
        showToast(`Removed "${currentPlaylistTarget}" from Library`);
      }
      try { localStorage.setItem('songdrop_saved_playlists', JSON.stringify(savedCuratedPlaylists)); } catch(e) {}
      updatePlaylistSaveUI();
    }

    function updatePlaylistSaveUI() {
      const btn = document.getElementById('pl-save-lib-btn');
      const icon = document.getElementById('pl-save-lib-icon');
      if (!btn || !currentPlaylistTarget) return;
      const isSaved = savedCuratedPlaylists.includes(currentPlaylistTarget);
      btn.className = isSaved
        ? 'p-2.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40 transition-colors'
        : 'p-2.5 rounded-full bg-brand-700 hover:bg-white/15 text-slate-200 border border-white/10 transition-colors';
      if (icon) icon.setAttribute('data-lucide', isSaved ? 'bookmark-check' : 'bookmark');
      scheduleLucideIcons();
    }

    function toggleFollowCurrentArtist() {
      if (!currentArtistTarget) return;
      haptic('light');
      const idx = followedArtists.indexOf(currentArtistTarget);
      if (idx === -1) {
        followedArtists.unshift(currentArtistTarget);
        showToast(`Following ${currentArtistTarget}`);
      } else {
        followedArtists.splice(idx, 1);
        showToast(`Unfollowed ${currentArtistTarget}`);
      }
      try { localStorage.setItem('songdrop_followed_artists', JSON.stringify(followedArtists)); } catch(e) {}
      updateArtistFollowUI();
    }

    function updateArtistFollowUI() {
      const btn = document.getElementById('artist-follow-btn');
      if (!btn || !currentArtistTarget) return;
      const isF = followedArtists.includes(currentArtistTarget);
      btn.textContent = isF ? 'Following' : 'Follow';
      btn.className = isF
        ? 'px-4 py-2 rounded-full bg-amber-400/20 text-amber-300 text-xs font-bold border border-amber-400/40 transition-all'
        : 'px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-all';
    }

    function recordRecentTrack(track) {
      if (!track || !track.id) return;
      recentTrackIds = [track.id, ...recentTrackIds.filter(id => id !== track.id)].slice(0, 60);
      try { localStorage.setItem('songdrop_recent_tracks', JSON.stringify(recentTrackIds)); } catch(e) {}
    }

    function clearRecentHistory() {
      recentTrackIds = [];
      try { localStorage.removeItem('songdrop_recent_tracks'); } catch(e) {}
      if (currentView === 'library' && currentLibTab === 'recent') switchLibrarySubtab('recent');
      showToast('Recently played history cleared.');
    }

    const UPL_THEMES = {
      gold:     { label: 'Midnight Gold', bg: 'from-amber-500/35 via-stone-900 to-zinc-950', accent: 'text-amber-300', ring: 'border-amber-400/35' },
      rose:     { label: 'Velvet Rose',   bg: 'from-rose-500/35 via-zinc-900 to-neutral-950', accent: 'text-rose-300', ring: 'border-rose-400/35' },
      violet:   { label: 'Neon Dusk',     bg: 'from-violet-500/35 via-slate-900 to-zinc-950', accent: 'text-violet-300', ring: 'border-violet-400/35' },
      emerald:  { label: 'Emerald Mist',  bg: 'from-emerald-500/35 via-slate-900 to-zinc-950', accent: 'text-emerald-300', ring: 'border-emerald-400/35' },
      sky:      { label: 'Deep Ocean',    bg: 'from-sky-500/35 via-slate-900 to-zinc-950', accent: 'text-sky-300', ring: 'border-sky-400/35' },
      obsidian: { label: 'Obsidian',      bg: 'from-zinc-600/30 via-zinc-900 to-black', accent: 'text-slate-200', ring: 'border-white/20' }
    };

    function getUplTheme(themeKey) {
      return UPL_THEMES[themeKey] || UPL_THEMES.gold;
    }

    function renderUserPlaylistCoverHtml(up, isHero = false) {
      const tracks = (up.trackIds || []).map(id => allTracks.find(x => x.id === id)).filter(Boolean);
      const uniqueCovers = [];
      for (const t of tracks) {
        const c = getTrackCover(t);
        if (c && !uniqueCovers.includes(c)) uniqueCovers.push(c);
        if (uniqueCovers.length >= 4) break;
      }
      if (uniqueCovers.length >= 4) {
        return `
          <div class="w-full h-full grid grid-cols-2 grid-rows-2 gap-0.5 bg-black">
            ${uniqueCovers.slice(0, 4).map(c => `<img loading="lazy" src="${c}" decoding="async" class="w-full h-full object-cover">`).join('')}
          </div>`;
      }
      if (uniqueCovers.length >= 1) {
        return `<img loading="lazy" src="${uniqueCovers[0]}" decoding="async" class="w-full h-full object-cover">`;
      }
      const th = getUplTheme(up.theme);
      const initials = ((up.name || 'P').trim().slice(0, 2) || 'PL').toUpperCase();
      return `
        <div class="w-full h-full bg-gradient-to-br ${th.bg} relative flex flex-col items-center justify-center p-3 overflow-hidden select-none">
          <div class="absolute inset-3 rounded-full border ${th.ring} opacity-45 pointer-events-none"></div>
          <div class="absolute inset-6 rounded-full border border-white/10 opacity-40 pointer-events-none"></div>
          <div class="w-11 h-11 ${isHero ? 'sm:w-14 sm:h-14' : ''} rounded-full bg-black/45 border ${th.ring} flex items-center justify-center shadow-inner backdrop-blur-sm">
            <span class="font-extrabold tracking-tight ${isHero ? 'text-base sm:text-lg' : 'text-sm'} ${th.accent}">${escHtml(initials)}</span>
          </div>
          <span class="mt-2 text-[9px] font-bold uppercase tracking-[0.2em] text-white/60 truncate max-w-full px-2">${escHtml(up.name || 'Playlist')}</span>
        </div>`;
    }

    let selectedNewPlTheme = 'gold';
    let selectedNewPlSeed = 'empty';

    function updatePlStudioPreview() {
      const prev = document.getElementById('inapp-pl-preview');
      const nameInp = document.getElementById('inapp-pl-name-input');
      if (!prev) return;
      const name = (nameInp ? nameInp.value : '').trim() || 'Untitled Mix';
      prev.innerHTML = renderUserPlaylistCoverHtml({ name, theme: selectedNewPlTheme, trackIds: [] }, false);
    }

    function selectNewPlTheme(key) {
      selectedNewPlTheme = key;
      Object.keys(UPL_THEMES).forEach(k => {
        const el = document.getElementById(`pl-theme-btn-${k}`);
        if (!el) return;
        el.classList.toggle('ring-2', k === key);
        el.classList.toggle('ring-white', k === key);
        el.classList.toggle('scale-110', k === key);
      });
      updatePlStudioPreview();
    }

    function selectNewPlSeed(seedKey) {
      selectedNewPlSeed = seedKey;
      ['empty', 'liked', 'night', 'persian', 'discover'].forEach(k => {
        const el = document.getElementById(`pl-seed-btn-${k}`);
        if (!el) return;
        const active = k === seedKey;
        el.className = active
          ? 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-black transition-all'
          : 'px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition-all';
      });
    }

    function buildSeedTrackIds(seedKey) {
      if (seedKey === 'liked') return favorites.slice(0, 12);
      if (seedKey === 'night') {
        const pool = allTracks.filter(t => isTrackVisible(t) && /night|rain|ambient|piano|sleep|chill/i.test((t.playlists || []).join(' ') + ' ' + (t.genre || '')));
        return pool.sort(() => Math.random() - 0.5).slice(0, 10).map(t => t.id);
      }
      if (seedKey === 'persian') {
        const pool = allTracks.filter(t => isTrackVisible(t) && /persian/i.test((t.playlists || []).join(' ') + ' ' + (t.genre || '')));
        return pool.sort(() => Math.random() - 0.5).slice(0, 10).map(t => t.id);
      }
      if (seedKey === 'discover') {
        const pool = allTracks.filter(t => isTrackVisible(t));
        return pool.sort(() => Math.random() - 0.5).slice(0, 10).map(t => t.id);
      }
      return [];
    }

    function submitCreateUserPlaylist() {
      const inp = document.getElementById('inapp-pl-name-input');
      const noteInp = document.getElementById('inapp-pl-note-input');
      const name = (inp ? inp.value : '').trim();
      if (!name) return;
      const note = (noteInp ? noteInp.value : '').trim();
      const id = 'upl_' + Date.now();
      const trackIds = buildSeedTrackIds(selectedNewPlSeed);
      userPlaylists.unshift({ id, name, note, theme: selectedNewPlTheme, trackIds });
      saveUserPlaylists();
      closeInAppDialog();
      showToast(`Created "${name}"`);
      openUserPlaylist(id);
    }

    function createUserPlaylistPrompt() {
      selectedNewPlTheme = 'gold';
      selectedNewPlSeed = 'empty';
      const swatches = Object.entries(UPL_THEMES).map(([k, th]) => `
        <button id="pl-theme-btn-${k}" type="button" onclick="selectNewPlTheme('${k}')" title="${th.label}" class="w-7 h-7 rounded-full bg-gradient-to-br ${th.bg} border border-white/25 transition-all ${k === 'gold' ? 'ring-2 ring-white scale-110' : ''}"></button>
      `).join('');
      const seeds = [
        ['empty', 'Start Empty'],
        ['liked', 'From Liked'],
        ['night', 'Late Night'],
        ['persian', 'Persian Gems'],
        ['discover', '10 Surprise Picks']
      ].map(([k, lbl]) => `
        <button id="pl-seed-btn-${k}" type="button" onclick="selectNewPlSeed('${k}')" class="${k === 'empty' ? 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-black transition-all' : 'px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition-all'}">${lbl}</button>
      `).join('');

      openInAppDialog({
        title: 'Create Playlist Studio',
        bodyHtml: `
          <div class="flex items-center gap-3.5">
            <div id="inapp-pl-preview" class="w-20 h-20 rounded-2xl overflow-hidden border border-white/15 flex-shrink-0 shadow-lg"></div>
            <div class="flex-1 space-y-2 min-w-0">
              <input id="inapp-pl-name-input" type="text" placeholder="Playlist name..." oninput="updatePlStudioPreview()" onkeydown="if(event.key==='Enter') submitCreateUserPlaylist()" class="w-full bg-brand-800 text-sm rounded-xl px-3.5 py-2.5 text-white placeholder-slate-500 border border-white/10 focus:border-amber-400/50 focus:outline-none">
              <input id="inapp-pl-note-input" type="text" placeholder="Optional vibe note..." class="w-full bg-brand-800/70 text-xs rounded-xl px-3.5 py-2 text-slate-200 placeholder-slate-500 border border-white/10 focus:border-amber-400/40 focus:outline-none">
            </div>
          </div>
          <div class="space-y-1.5">
            <span class="text-[10px] font-bold uppercase tracking-wider text-brand-muted">Cover Vibe</span>
            <div class="flex items-center gap-2.5">${swatches}</div>
          </div>
          <div class="space-y-1.5">
            <span class="text-[10px] font-bold uppercase tracking-wider text-brand-muted">Quick Start (Optional)</span>
            <div class="flex flex-wrap gap-1.5">${seeds}</div>
          </div>
        `,
        actionsHtml: `
          <button onclick="closeInAppDialog()" class="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold">Cancel</button>
          <button onclick="submitCreateUserPlaylist()" class="px-4 py-2 rounded-xl bg-white text-black text-xs font-bold hover:bg-slate-200">Create &amp; Open</button>
        `
      });
      updatePlStudioPreview();
      setTimeout(() => { const i = document.getElementById('inapp-pl-name-input'); if (i) i.focus(); }, 60);
    }

    function editCurrentUserPlaylistPrompt() {
      if (!currentListTarget || !currentListTarget.startsWith('upl:')) return;
      const uplId = currentListTarget.slice(4);
      const pl = userPlaylists.find(p => p.id === uplId);
      if (!pl) return;
      selectedNewPlTheme = pl.theme || 'gold';
      const swatches = Object.entries(UPL_THEMES).map(([k, th]) => `
        <button id="pl-theme-btn-${k}" type="button" onclick="selectNewPlTheme('${k}')" title="${th.label}" class="w-7 h-7 rounded-full bg-gradient-to-br ${th.bg} border border-white/25 transition-all ${k === selectedNewPlTheme ? 'ring-2 ring-white scale-110' : ''}"></button>
      `).join('');
      openInAppDialog({
        title: 'Edit Playlist',
        bodyHtml: `
          <div class="space-y-2.5">
            <input id="inapp-pl-edit-name" type="text" value="${escHtml(pl.name)}" placeholder="Playlist name..." class="w-full bg-brand-800 text-sm rounded-xl px-3.5 py-2.5 text-white border border-white/10 focus:border-amber-400/50 focus:outline-none">
            <input id="inapp-pl-edit-note" type="text" value="${escHtml(pl.note || '')}" placeholder="Optional vibe note..." class="w-full bg-brand-800/70 text-xs rounded-xl px-3.5 py-2 text-slate-200 border border-white/10 focus:border-amber-400/40 focus:outline-none">
          </div>
          <div class="space-y-1.5">
            <span class="text-[10px] font-bold uppercase tracking-wider text-brand-muted">Cover Vibe</span>
            <div class="flex items-center gap-2.5">${swatches}</div>
          </div>
        `,
        actionsHtml: `
          <button onclick="closeInAppDialog()" class="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold">Cancel</button>
          <button onclick="submitEditUserPlaylist('${uplId}')" class="px-4 py-2 rounded-xl bg-white text-black text-xs font-bold hover:bg-slate-200">Save</button>
        `
      });
    }

    function submitEditUserPlaylist(uplId) {
      const pl = userPlaylists.find(p => p.id === uplId);
      if (!pl) return closeInAppDialog();
      const name = (document.getElementById('inapp-pl-edit-name')?.value || '').trim();
      if (!name) return;
      pl.name = name;
      pl.note = (document.getElementById('inapp-pl-edit-note')?.value || '').trim();
      pl.theme = selectedNewPlTheme;
      saveUserPlaylists();
      closeInAppDialog();
      renderListView(`upl:${uplId}`, true);
      showToast('Playlist updated');
    }

    function deleteCurrentUserPlaylist() {
      if (!currentListTarget || !currentListTarget.startsWith('upl:')) return;
      deleteUserPlaylist(currentListTarget.slice(4));
    }

    function removeTrackFromUserPlaylist(e, uplId, trackId) {
      if (e) e.stopPropagation();
      const pl = userPlaylists.find(p => p.id === uplId);
      if (!pl) return;
      pl.trackIds = pl.trackIds.filter(id => id !== trackId);
      saveUserPlaylists();
      renderListView(`upl:${uplId}`, true);
      showToast('Removed from playlist');
    }

    function deleteUserPlaylist(uplId) {
      const idx = userPlaylists.findIndex(p => p.id === uplId);
      if (idx === -1) return;
      const name = userPlaylists[idx].name;
      openInAppDialog({
        title: 'Delete Playlist',
        bodyHtml: `<p class="text-xs text-slate-300">Are you sure you want to delete <span class="text-white font-bold">"${escHtml(name)}"</span>?</p>`,
        actionsHtml: `
          <button onclick="closeInAppDialog()" class="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold">Cancel</button>
          <button onclick="confirmDeleteUserPlaylist('${uplId}')" class="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold">Delete</button>
        `
      });
    }

    function confirmDeleteUserPlaylist(uplId) {
      const idx = userPlaylists.findIndex(p => p.id === uplId);
      if (idx === -1) return closeInAppDialog();
      const name = userPlaylists[idx].name;
      userPlaylists.splice(idx, 1);
      saveUserPlaylists();
      closeInAppDialog();
      if (currentView === 'library' && currentLibTab === 'playlists') switchLibrarySubtab('playlists');
      else navigateTo('library');
      showToast(`Deleted "${name}"`);
    }

    function addTrackToUserPlaylistPrompt(trackId, e) {
      if (e) e.stopPropagation();
      const t = allTracks.find(x => x.id === trackId) || playingQueue[currentIndex];
      if (!t) return;
      const listHtml = userPlaylists.length
        ? `<div class="space-y-1.5 max-h-48 overflow-y-auto">${userPlaylists.map(p => {
            const hasIt = p.trackIds.includes(t.id);
            return `
              <button onclick="assignTrackToUserPl('${p.id}', '${t.id}')" class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-left text-xs text-white transition-colors">
                <span class="font-semibold truncate">${escHtml(p.name)}</span>
                <span class="text-[10px] ${hasIt ? 'text-emerald-400 font-bold' : 'text-brand-muted'}">${hasIt ? '✓ Added' : `${p.trackIds.length} tracks`}</span>
              </button>`;
          }).join('')}</div>`
        : `<p class="text-xs text-brand-muted">No personal playlists yet. Create one below:</p>`;
      openInAppDialog({
        title: 'Add to Playlist',
        bodyHtml: `
          <p class="text-xs text-slate-300 truncate">${escHtml(t.artist)} — ${escHtml(t.title)}</p>
          ${listHtml}
          <div class="flex gap-2 pt-1">
            <input id="inapp-quick-pl-name" type="text" placeholder="Or new playlist name..." onkeydown="if(event.key==='Enter') createAndAddTrackToPl('${t.id}')" class="flex-1 bg-brand-800 text-xs rounded-xl px-3 py-2 text-white placeholder-slate-500 border border-white/10 focus:outline-none">
            <button onclick="createAndAddTrackToPl('${t.id}')" class="px-3.5 py-2 rounded-xl bg-amber-400 text-black text-xs font-bold">Create</button>
          </div>
        `,
        actionsHtml: `<button onclick="closeInAppDialog()" class="px-4 py-2 rounded-xl bg-white/5 text-slate-300 text-xs font-semibold">Close</button>`
      });
    }

    function assignTrackToUserPl(uplId, trackId) {
      const pl = userPlaylists.find(p => p.id === uplId);
      if (!pl) return;
      if (!pl.trackIds.includes(trackId)) pl.trackIds.unshift(trackId);
      saveUserPlaylists();
      closeInAppDialog();
      showToast(`Added to "${pl.name}"`);
    }

    function createAndAddTrackToPl(trackId) {
      const inp = document.getElementById('inapp-quick-pl-name');
      const name = (inp ? inp.value : '').trim();
      if (!name) return;
      userPlaylists.unshift({ id: 'upl_' + Date.now(), name, note: '', theme: 'gold', trackIds: [trackId] });
      saveUserPlaylists();
      closeInAppDialog();
      showToast(`Created & added to "${name}"`);
    }

    function openUserPlaylist(uplId) {
      const upl = userPlaylists.find(p => p.id === uplId);
      if (!upl) return;
      navigateTo('list', `upl:${uplId}`);
    }

    function renderFavoritesTab() {
      const box = document.getElementById('lib-content-favorites');
      const baseFavs = favorites.map(id => allTracks.find(t => t.id === id)).filter(Boolean);
      if (baseFavs.length === 0) {
        viewTracks = [];
        box.innerHTML = `
          <div class="py-20 text-center space-y-3">
            <div class="w-14 h-14 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center mx-auto">
              <i data-lucide="heart" class="w-6 h-6"></i>
            </div>
            <h3 class="text-sm font-bold text-white">Your Sanctuary is Empty</h3>
            <p class="text-xs text-brand-muted max-w-xs mx-auto">Tap the heart icon on any track in the vault to collect your personal masterpieces here.</p>
            <button onclick="switchTab('home')" class="px-5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-all">Explore the Vault</button>
          </div>`;
        scheduleLucideIcons();
        return;
      }

      let filtered = baseFavs;
      if (favSearchQuery) {
        const q = favSearchQuery.toLowerCase();
        filtered = filtered.filter(t =>
          (t.title || '').toLowerCase().includes(q) ||
          (t.artist || '').toLowerCase().includes(q) ||
          (t.album || '').toLowerCase().includes(q)
        );
      }
      if (favSortMode === 'artist') filtered = [...filtered].sort((a, b) => (a.artist || '').localeCompare(b.artist || ''));
      else if (favSortMode === 'title') filtered = [...filtered].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      else if (favSortMode === 'duration') filtered = [...filtered].sort((a, b) => (b.duration || 0) - (a.duration || 0));

      viewTracks = filtered;
      const totalMins = Math.round(baseFavs.reduce((acc, t) => acc + (t.duration || 0), 0) / 60);
      const sortPills = [
        ['recent', 'Recent'],
        ['artist', 'Artist'],
        ['title', 'Title'],
        ['duration', 'Duration']
      ].map(([mode, label]) => `
        <button onclick="favSortMode='${mode}'; renderFavoritesTab();" class="px-3 py-1 rounded-full text-[11px] font-semibold transition-all flex-shrink-0 ${favSortMode === mode ? 'bg-white text-black shadow-sm' : 'bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10'}">${label}</button>
      `).join('');

      box.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-rose-950/40 via-brand-800/60 to-brand-900 border border-rose-500/15 mb-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-rose-400 animate-pulse"></span>
              <span class="text-[10px] font-bold uppercase tracking-widest text-rose-300">Personal Sanctuary</span>
            </div>
            <h3 class="text-lg font-black text-white tracking-tight mt-0.5">Liked Masterpieces</h3>
            <p class="text-xs text-brand-muted">${baseFavs.length} tracks • ${totalMins} minutes of curated solitude</p>
          </div>
          <div class="flex flex-wrap items-center gap-2 flex-shrink-0">
            <button onclick="playAllFavorites(false)" class="flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold text-xs shadow-lg active:scale-95 transition-all">
              <i data-lucide="play" class="w-3.5 h-3.5 fill-current"></i>
              <span>Play All</span>
            </button>
            <button onclick="playAllFavorites(true)" class="flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white font-semibold text-xs border border-white/10 active:scale-95 transition-all">
              <i data-lucide="shuffle" class="w-3.5 h-3.5 text-sky-400"></i>
              <span>Shuffle</span>
            </button>
            <button onclick="queueAllFavorites()" class="px-3 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs font-semibold border border-white/10 transition-all" title="Add all liked songs to queue">
              + Queue
            </button>
          </div>
        </div>
        <div class="flex flex-col sm:flex-row sm:items-center gap-2.5 mb-2">
          <input type="text" id="fav-search-input" value="${escHtml(favSearchQuery)}" oninput="onFavSearchInput(this.value)" placeholder="Search liked songs..." class="flex-1 bg-brand-800 text-xs rounded-full px-4 py-2 text-white placeholder-slate-500 border border-white/10 focus:outline-none focus:border-white/25">
          <div class="flex items-center gap-1.5 overflow-x-auto hide-scrollbar">${sortPills}</div>
        </div>
        <div id="fav-tracks-list" class="space-y-1.5">${filtered.length ? filtered.map(t => renderTrackRow(t)).join('') : '<div class="py-12 text-center text-xs text-brand-muted">No liked songs match your filter.</div>'}</div>
      `;
      scheduleLucideIcons();
    }

    function onFavSearchInput(val) {
      favSearchQuery = (val || '').trim();
      const listEl = document.getElementById('fav-tracks-list');
      if (!listEl) { renderFavoritesTab(); return; }
      const baseFavs = favorites.map(id => allTracks.find(t => t.id === id)).filter(Boolean);
      const q = favSearchQuery.toLowerCase();
      let filtered = q
        ? baseFavs.filter(t => (t.title || '').toLowerCase().includes(q) || (t.artist || '').toLowerCase().includes(q) || (t.album || '').toLowerCase().includes(q))
        : [...baseFavs];
      if (favSortMode === 'title') filtered.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      else if (favSortMode === 'artist') filtered.sort((a, b) => (a.artist || '').localeCompare(b.artist || ''));
      else if (favSortMode === 'duration') filtered.sort((a, b) => (b.duration || 0) - (a.duration || 0));
      viewTracks = filtered;
      listEl.innerHTML = filtered.length
        ? filtered.map(t => renderTrackRow(t)).join('')
        : '<div class="py-12 text-center text-xs text-brand-muted">No liked songs match your filter.</div>';
      scheduleLucideIcons();
    }

    function queueAllFavorites() {
      const favTracks = favorites.map(id => allTracks.find(t => t.id === id)).filter(Boolean);
      if (!favTracks.length) return;
      const existing = new Set(playingQueue.map(t => t.id));
      const toAdd = favTracks.filter(t => !existing.has(t.id));
      playingQueue = [...playingQueue, ...toAdd];
      renderQueuePanel();
      savePlaybackState();
      showToast(`Added ${toAdd.length} liked tracks to queue.`);
    }

    async function renderDownloadsTab() {
      const box = document.getElementById('lib-content-downloads');
      const dlTracks = allTracks.filter(t => offlineTrackIds.has(String(t.id)));
      viewTracks = dlTracks;

      let storageStr = '';
      if (navigator.storage && navigator.storage.estimate) {
        try {
          const est = await navigator.storage.estimate();
          const usedMb = ((est.usage || 0) / (1024 * 1024)).toFixed(1);
          storageStr = ` • ${usedMb} MB used`;
        } catch(e) {}
      }

      if (dlTracks.length === 0) {
        box.innerHTML = `
          <div class="py-14 px-6 text-center rounded-3xl bg-brand-800/40 border border-white/5 space-y-3">
            <div class="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
              <i data-lucide="arrow-down-circle" class="w-5 h-5"></i>
            </div>
            <h3 class="text-sm font-bold text-white">No Offline Downloads Yet</h3>
            <p class="text-xs text-brand-muted max-w-xs mx-auto leading-relaxed">Tap the download icon in the player or on any room to listen offline with zero internet.</p>
            <div class="pt-1">
              <button type="button" onclick="switchTab('vault')" class="px-4 py-2 rounded-full bg-white text-black text-xs font-bold hover:bg-slate-200 transition-colors">Explore Vault</button>
            </div>
          </div>`;
        scheduleLucideIcons();
        return;
      }

      box.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-emerald-950/40 via-brand-800/60 to-brand-900 border border-emerald-500/20 mb-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span class="text-[10px] font-bold uppercase tracking-widest text-emerald-300">Offline Vault</span>
            </div>
            <h3 class="text-lg font-black text-white tracking-tight mt-0.5">Downloaded Audio</h3>
            <p class="text-xs text-brand-muted">${dlTracks.length} offline tracks ready${storageStr}</p>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            <button onclick="playViewQueue(false)" class="flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-400 hover:bg-emerald-300 text-black font-bold text-xs shadow-lg active:scale-95 transition-all">
              <i data-lucide="play" class="w-3.5 h-3.5 fill-current"></i>
              <span>Play Offline</span>
            </button>
            <button onclick="clearAllOfflineTracks()" class="px-3.5 py-2 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold border border-rose-500/25 transition-all">
              Clear All
            </button>
          </div>
        </div>
        <div class="space-y-1.5">
          ${dlTracks.map(t => `
            <div class="flex items-center gap-2">
              <div class="flex-1 min-w-0">${renderTrackRow(t)}</div>
              <button onclick="deleteOfflineTrack('${t.id}')" class="p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors flex-shrink-0" title="Remove offline copy">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            </div>
          `).join('')}
        </div>`;
      scheduleLucideIcons();
    }

