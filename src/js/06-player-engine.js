    // ================= CLOUDFLARE REAL STREAMING ENGINE =================
    const recentShuffleIds = [];
    function recordShufflePlay(track) {
      if (!track || !track.id) return;
      const idx = recentShuffleIds.indexOf(track.id);
      if (idx !== -1) recentShuffleIds.splice(idx, 1);
      recentShuffleIds.push(track.id);
      if (recentShuffleIds.length > 60) recentShuffleIds.shift();
    }

    function savePlaybackState() {
      try {
        const cur = playingQueue[currentIndex];
        if (!cur) return;
        localStorage.setItem('poabm_last_track', cur.id);
        const capSlice = (arr) => arr.length > 1000
          ? arr.slice(Math.max(0, currentIndex - 50), Math.max(0, currentIndex - 50) + 1000)
          : arr;
        localStorage.setItem('poabm_playback_state', JSON.stringify({
          trackId: cur.id,
          sourcePlaylist: playingSourcePlaylist || null,
          sourceLabel: playingSourceLabel || playingSourcePlaylist || null,
          queueIds: capSlice(playingQueue).map(t => t.id),
          originalQueueIds: capSlice(originalQueue).map(t => t.id)
        }));
      } catch(e) {}
    }

    // Smart Balanced Fisher-Yates Shuffle:
    // - Zero duplicates in a cycle
    // - Avoids recently played tracks at the start of a new cycle
    // - Enforces a multi-track artist cooldown window + genre variety
    function shuffleArray(arr, anchorTrack = null) {
      if (!arr || arr.length <= 1) return [...(arr || [])];

      // 1. Deduplicate by track id so a track can never appear twice in one cycle
      const seenIds = new Set();
      const pool = [];
      for (const t of arr) {
        if (t && !seenIds.has(t.id)) {
          seenIds.add(t.id);
          pool.push(t);
        }
      }

      // 2. Unbiased Fisher-Yates shuffle
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }

      // 3. Push recently played tracks toward the back if pool is large enough
      const recentSet = new Set(recentShuffleIds.slice(-Math.min(25, Math.floor(pool.length * 0.35))));
      if (recentSet.size > 0 && pool.length > 6) {
        const fresh = [];
        const stale = [];
        for (const t of pool) (recentSet.has(t.id) ? stale : fresh).push(t);
        pool.length = 0;
        pool.push(...fresh, ...stale);
      }

      // 4. Multi-window Artist Cooldown (splitArtists-aware) + Genre Dispersion
      const result = [];
      const recentArtistSets = [];
      const getArtistList = (t) => splitArtists((t && t.artist) || '').map(a => a.toLowerCase());
      let lastGenre = anchorTrack && anchorTrack.genres && anchorTrack.genres[0] ? anchorTrack.genres[0] : '';
      if (anchorTrack && anchorTrack.artist) {
        recentArtistSets.push(new Set(getArtistList(anchorTrack)));
      }

      const ARTIST_COOLDOWN = 4;
      while (pool.length > 0) {
        let bestIdx = -1;
        let fallbackNoImmediateIdx = -1;
        const limit = Math.min(pool.length, 40);
        const lastSet = recentArtistSets.length > 0 ? recentArtistSets[recentArtistSets.length - 1] : null;

        for (let i = 0; i < limit; i++) {
          const cand = pool[i];
          const candArts = getArtistList(cand);
          const g = (cand.genres && cand.genres[0]) || '';
          const inCooldown = candArts.some(a => recentArtistSets.some(s => s.has(a)));
          const isImmediate = lastSet ? candArts.some(a => lastSet.has(a)) : false;

          if (!inCooldown && (!lastGenre || g !== lastGenre)) {
            bestIdx = i;
            break;
          }
          if (!inCooldown && bestIdx === -1) {
            bestIdx = i;
          }
          if (!isImmediate && fallbackNoImmediateIdx === -1) {
            fallbackNoImmediateIdx = i;
          }
        }

        const pickIdx = bestIdx !== -1 ? bestIdx : (fallbackNoImmediateIdx !== -1 ? fallbackNoImmediateIdx : 0);
        const picked = pool.splice(pickIdx, 1)[0];
        result.push(picked);

        const pArts = getArtistList(picked);
        if (pArts.length) {
          recentArtistSets.push(new Set(pArts));
          if (recentArtistSets.length > ARTIST_COOLDOWN) recentArtistSets.shift();
        }
        lastGenre = (picked.genres && picked.genres[0]) || lastGenre;
      }

      return result;
    }

    function updateShuffleRepeatUI() {
      const shBtn = document.getElementById('btn-fs-shuffle');
      const shDot = document.getElementById('dot-shuffle');
      shBtn.classList.toggle('text-amber-300', isShuffle);
      shBtn.classList.toggle('bg-amber-400/15', isShuffle);
      shBtn.classList.toggle('border-amber-400/30', isShuffle);
      shBtn.classList.toggle('border-transparent', !isShuffle);
      shBtn.classList.toggle('text-slate-400', !isShuffle);
      shDot.classList.toggle('hidden', !isShuffle);

      const rpBtn = document.getElementById('btn-fs-repeat');
      const rpDot = document.getElementById('dot-repeat');
      const rpIcon = document.getElementById('icon-fs-repeat');
      const rpOne = document.getElementById('badge-repeat-one');
      const isRpActive = repeatMode !== 'off';
      rpBtn.classList.toggle('text-amber-300', isRpActive);
      rpBtn.classList.toggle('bg-amber-400/15', isRpActive);
      rpBtn.classList.toggle('border-amber-400/30', isRpActive);
      rpBtn.classList.toggle('border-transparent', !isRpActive);
      rpBtn.classList.toggle('text-slate-400', !isRpActive);
      rpDot.classList.toggle('hidden', !isRpActive);
      if (rpOne) rpOne.classList.toggle('hidden', repeatMode !== 'one');
      rpIcon.setAttribute('data-lucide', repeatMode === 'one' ? 'repeat-1' : 'repeat');
      scheduleLucideIcons();
    }

    function playTrackFromView(trackId) {
      haptic('light');
      playingSourcePlaylist = (currentView === 'playlist' && currentPlaylistTarget) ? currentPlaylistTarget : null;
      playingSourceLabel = getActiveViewLabel();
      originalQueue = [...viewTracks];
      const clicked = originalQueue.find(t => t.id === trackId);
      if (!clicked) return;
      if (isShuffle) {
        const rest = originalQueue.filter(t => t.id !== trackId);
        playingQueue = [clicked, ...shuffleArray(rest, clicked)];
        currentIndex = 0;
      } else {
        playingQueue = [...originalQueue];
        currentIndex = playingQueue.findIndex(t => t.id === trackId);
      }
      loadTrack(playingQueue[currentIndex]);
    }
    
    // ================= SMART ARTIST SPACING (ANTI-CLUMPING) =================
    function applySmartArtistSpacing(trackList) {
      if (!trackList || trackList.length <= 2) return [...trackList];
      const pool = [...trackList];
      const spaced = [];
      while (pool.length > 0) {
        const lastArtist = spaced.length > 0 ? (spaced[spaced.length - 1].artist || '').trim().toLowerCase() : null;
        let candidateIdx = -1;
        for (let i = 0; i < pool.length; i++) {
          const art = (pool[i].artist || '').trim().toLowerCase();
          if (art !== lastArtist) {
            candidateIdx = i;
            break;
          }
        }
        if (candidateIdx === -1) candidateIdx = 0;
        spaced.push(pool.splice(candidateIdx, 1)[0]);
      }
      return spaced;
    }



    // ================= COLLECTIONS LOGIC & RENDERING =================
    const COLLECTIONS = {
    "The Groove Drops": {
        "tagline": "Rhythm, club, disco & kinetic electronic beats",
        "desc": "From French Touch & modern nu-disco to hypnotic underground house and raw 90s raves.",
        "icon": "disc",
        "color": "#ec4899",
        "gradient": "from-pink-950/70 via-purple-950/50 to-brand-950",
        "playlists": [
            "Trip The Light Fantastic",
            "Parisian Touch",
            "Indie Euphoria",
            "Velvet Dancefloor",
            "Afterhours 2AM",
            "Midnight Chrome",
            "Warehouse 90s",
            "Neon & New Wave"
        ]
    },
    "The Riff Drops": {
        "tagline": "Guitars, raw energy, psychedelic drift & heavy distortion",
        "desc": "High-octane British & NY indie rock, stoner fuzz, post-punk shadows and progressive suites.",
        "icon": "flame",
        "color": "#f97316",
        "gradient": "from-amber-950/70 via-orange-950/50 to-brand-950",
        "playlists": [
            "Kinetic Indie",
            "Albion & Britrock",
            "Punk & 90s Alt",
            "Classic Rock & Roots",
            "Haze & Shoegaze",
            "Astral & Psychedelic",
            "The Prog Odyssey",
            "Desert Fuzz",
            "Shadowplay",
            "Obsidian Mass"
        ]
    },
    "The Nocturnes": {
        "tagline": "Solitude, naked midnight melancholy & ambient tranquility",
        "desc": "Slowcore minimalism, ethereal female voices, chamber acoustics, trip-hop and neo-classical piano.",
        "icon": "moon",
        "color": "#6366f1",
        "gradient": "from-indigo-950/70 via-slate-950/50 to-brand-950",
        "playlists": [
            "Tears of Solitude",
            "Melancholic Muses",
            "Heartstrings",
            "Rain & Cigarettes",
            "3AM Piano & Rain",
            "Dark Americana",
            "Bedroom Reverie",
            "Subterranean 3AM",
            "Organic Electronica",
            "Quietude"
        ]
    },
    "The Blue Note Salon": {
        "tagline": "Aristocratic smoky jazz noir, late-night piano & silken neo-soul",
        "desc": "Smoky late-night jazz bars, cinematic piano noir, deep neo-soul and nocturnal velvet R&B.",
        "icon": "music",
        "color": "#0ea5e9",
        "gradient": "from-sky-950/70 via-blue-950/50 to-brand-950",
        "playlists": [
            "Jupiter Jazz",
            "Velvet Soul & R&B"
        ]
    },
    "The Flow Drops": {
        "tagline": "Hard-hitting cadence, razor lyricism & urban underground beats",
        "desc": "Introspective midnight rap, jazz-laced storytelling, East Coast cadence and lyrical poetry.",
        "icon": "mic-2",
        "color": "#e11d48",
        "gradient": "from-rose-950/70 via-stone-950/50 to-brand-950",
        "playlists": [
            "Concrete & Cadence",
            "Poetic & Nocturnal Rap"
        ]
    },
    "The Boutiques": {
        "tagline": "Rare avant-garde curiosities, long-form suites & world cinema",
        "desc": "Art-pop experimentation, 7+ minute monumental suites, French chansons, Japanese city pop, soundtracks and raw one-take sessions.",
        "icon": "sparkles",
        "color": "#a855f7",
        "gradient": "from-purple-950/70 via-fuchsia-950/50 to-brand-950",
        "playlists": [
            "Strange Frequencies",
            "Sunlit Sirens",
            "Grand Odysseys",
            "City Pop",
            "Avant-Latino",
            "Chansons",
            "Reimagined",
            "Cinema & Scores",
            "Duets & Broken Hearts",
            "One-Take & Studio Sessions"
        ]
    },
    "The Persian Sanctuary": {
        "tagline": "Golden-era classics, Tehran underground indie & raw Persian bars",
        "desc": "A dedicated archive of Iranian music: timeless pre-revolution legends, modern alternative rock and conscious underground hip-hop.",
        "icon": "feather",
        "color": "#10b981",
        "gradient": "from-emerald-950/70 via-teal-950/50 to-brand-950",
        "playlists": [
            "Persian Classics",
            "Persian Indie & Alt",
            "Persian Rap"
        ]
    }
};

    function formatTrackCount(n) {
      const num = Number(n || 0);
      return num === 1 ? '1 track' : `${num.toLocaleString()} tracks`;
    }

    function getCollectionUniqueTrackCount(playlists) {
      const plSet = new Set(playlists || []);
      let count = 0;
      for (const t of allTracks) {
        if (!t.hidden && t.playlists && t.playlists.some(p => plSet.has(p))) count++;
      }
      return count;
    }

    function renderCollectionCard(colName, col, isCompact = false) {
      const trackCount = getCollectionUniqueTrackCount(col.playlists);
      if (isCompact) {
        return `
          <div onclick="navigateTo('collection', '${safeEnc(colName)}')" class="group cursor-pointer relative overflow-hidden rounded-2xl p-3 sm:p-3.5 bg-gradient-to-br ${col.gradient} border border-white/10 hover:border-amber-400/40 transition-all soft-shadow flex flex-col justify-between min-h-[112px] sm:min-h-[122px]">
            <div class="flex items-start justify-between gap-1.5">
              <div class="min-w-0">
                <span class="text-[8px] sm:text-[9px] font-bold uppercase tracking-wider text-amber-300/90">${col.playlists.length} Rooms</span>
                <h3 class="text-xs sm:text-sm font-extrabold text-white tracking-tight group-hover:text-amber-200 transition-colors mt-0.5 leading-snug line-clamp-2">${escHtml(colName)}</h3>
              </div>
              <button onclick="event.stopPropagation(); shuffleCollectionDirectly('${safeEnc(colName)}')" class="icon-hit-expand w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-all hover:scale-110 active:scale-95 border border-white/10 shadow-sm flex-shrink-0" title="Shuffle ${escHtml(colName)}">
                <i data-lucide="shuffle" class="w-3 h-3"></i>
              </button>
            </div>
            <div>
              <p class="text-[10px] text-slate-300/85 line-clamp-2 leading-snug mt-1">${escHtml(col.tagline)}</p>
              <div class="flex items-center gap-2 text-[9px] text-brand-muted mt-1.5 pt-1 border-t border-white/5">
                <span>${formatTrackCount(trackCount)}</span>
              </div>
            </div>
          </div>
        `;
      }
      const previewCovers = col.playlists.filter(p => (catalog.playlists[p] || 0) > 0).slice(0, 3);
      const miniCoversHtml = (previewCovers.length ? previewCovers : col.playlists.slice(0, 3)).map((pl, idx) => {
        const tilt = idx === 0 ? '-rotate-6' : (idx === 2 ? 'rotate-6' : '');
        const z = idx === 1 ? 'z-20' : (idx === 0 ? 'z-10' : 'z-0');
        return `<img loading="lazy" src="${getPlaylistCover(pl)}" onerror="handleCoverFallback(this, '${safeEnc(pl)}')" alt="" decoding="async" class="w-11 h-11 rounded-xl object-cover border border-white/25 shadow-lg ${tilt} ${z} transition-transform duration-300 group-hover:rotate-0 group-hover:scale-105 bg-brand-900">`;
      }).join('');

      return `
        <div onclick="navigateTo('collection', '${safeEnc(colName)}')" class="vault-col-card group relative overflow-hidden bg-gradient-to-br ${col.gradient} soft-shadow">
          <div class="flex items-start justify-between gap-2">
            <div>
              <span class="text-[9px] font-bold uppercase tracking-widest text-amber-300/90">${col.playlists.length} Listening Rooms</span>
              <h3 class="text-base sm:text-lg font-extrabold text-white tracking-tight group-hover:text-amber-200 transition-colors mt-0.5">${escHtml(colName)}</h3>
            </div>
            <button type="button" onclick="event.stopPropagation(); shuffleCollectionDirectly('${safeEnc(colName)}')" class="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-all hover:scale-110 active:scale-95 border border-white/10 shadow-md flex-shrink-0" aria-label="Shuffle ${escHtml(colName)}" title="Shuffle ${escHtml(colName)}">
              <i data-lucide="shuffle" class="w-3.5 h-3.5" aria-hidden="true"></i>
            </button>
          </div>
          <div class="flex items-center justify-between gap-3 mt-3">
            <p class="text-[11px] text-slate-300 line-clamp-2 leading-relaxed flex-1 min-w-0">${escHtml(col.tagline)}</p>
            <div class="hidden sm:flex items-center -space-x-3 group-hover:-space-x-1.5 transition-all duration-300 flex-shrink-0 pr-1" aria-hidden="true">
              ${miniCoversHtml}
            </div>
          </div>
          <div class="flex items-center gap-2 text-[10px] text-brand-muted mt-3 pt-2.5 border-t border-white/10">
            <span>${formatTrackCount(trackCount)}</span>
          </div>
        </div>
      `;
    }

    function renderCollectionsGrid() {
      const vaultGrid = document.getElementById('vault-collections-grid');
      if (vaultGrid) vaultGrid.innerHTML = Object.entries(COLLECTIONS).map(([name, data]) => renderCollectionCard(name, data, false)).join('');
    }

    function renderVaultBrowser(subtab) {
      switchVaultSubtab(subtab || currentVaultSubtab || 'collections');
    }

    let currentCollectionTarget = null;
    function renderCollectionDetail(colName) {
      currentCollectionTarget = colName;
      const col = COLLECTIONS[colName];
      if (!col) return;

      const trackCount = getCollectionUniqueTrackCount(col.playlists);
      document.getElementById('col-hero-title').textContent = colName;
      document.getElementById('col-hero-desc').textContent = col.desc;
      document.getElementById('col-hero-stats').textContent = `${col.playlists.length} Listening Rooms • ${formatTrackCount(trackCount)} in The Master Vault`;
      updateAmbientGlow(col.color || '#334155');

      const plGrid = document.getElementById('col-playlists-grid');
      if (plGrid) {
        plGrid.innerHTML = col.playlists.map(pl => {
          const count = catalog.playlists[pl] || 0;
          const cover = getPlaylistCover(pl);
          const conf = plConfig[pl] || {};
          return `
            <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" class="group cursor-pointer rounded-2xl overflow-hidden glass-panel transition-all hover:-translate-y-1.5 hover:border-amber-400/40 relative soft-shadow">
              <div class="w-full aspect-square relative bg-brand-700 overflow-hidden">
                <img loading="lazy" src="${cover}" onerror="handleCoverFallback(this, '${safeEnc(pl)}')" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
                <!-- Discreet Frosted Track Count Pill in Top-Right Corner -->
                <div class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-[9px] font-bold text-white/90 border border-white/15 tracking-wider shadow pointer-events-none">
                  ${count} tracks
                </div>
            <!-- Corner Play Button (keeps card click dedicated to opening Playlist Detail) -->
            <button onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" aria-label="Play ${escHtml(pl)}" title="Play ${escHtml(pl)}" class="absolute bottom-2.5 right-2.5 w-9 h-9 rounded-full bg-amber-400 hover:bg-amber-300 text-black flex items-center justify-center shadow-xl opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transform sm:translate-y-1 sm:group-hover:translate-y-0 transition-all hover:scale-110 active:scale-95 z-10">
              <i data-lucide="play" class="w-4 h-4 fill-current ml-0.5"></i>
            </button>
              </div>
            </div>
          `;
        }).join('');
      }

      scheduleLucideIcons();
    }

    function playCollectionQueue(shuffle = false) {
      if (!currentCollectionTarget) return;
      const col = COLLECTIONS[currentCollectionTarget];
      if (!col) return;
      haptic('medium');

      const plsSet = new Set(col.playlists);
      const tracks = allTracks.filter(t => !t.hidden && t.playlists && t.playlists.some(p => plsSet.has(p)));
      if (tracks.length === 0) return;

      viewTracks = tracks;
      playViewQueue(shuffle);
    }

    function shuffleCollectionDirectly(rawColName) {
      const colName = decodeURIComponent(rawColName);
      currentCollectionTarget = colName;
      playCollectionQueue(true);
    }

    let playingSourcePlaylist = null;
    let playingSourceLabel = null;
    function getActiveViewLabel() {
      if (currentView === 'playlist' && currentPlaylistTarget) return currentPlaylistTarget;
      if (currentView === 'artist' && currentArtistTarget) return currentArtistTarget;
      if (currentView === 'genre' && currentGenreTarget) return currentGenreTarget;
      if (currentView === 'collection' && currentCollectionTarget) return currentCollectionTarget;
      if (currentView === 'library') return 'Your Library';
      if (currentView === 'vault') return 'The Master Vault';
      return 'Song Drop';
    }
    function playViewQueue(shuffle = false) {
      haptic('medium');
      if (!viewTracks || viewTracks.length === 0) return;
      playingSourcePlaylist = (currentView === 'playlist' && currentPlaylistTarget) ? currentPlaylistTarget : null;
      playingSourceLabel = getActiveViewLabel();
      originalQueue = [...viewTracks];
      isShuffle = shuffle;
      localStorage.setItem('poabm_shuffle', String(isShuffle));
      playingQueue = shuffle ? shuffleArray(originalQueue) : [...originalQueue];
      currentIndex = 0;
      updateShuffleRepeatUI();
      loadTrack(playingQueue[0]);
    }

    function openCoverLightbox(src, title) {
      if (!src) return;
      let modal = document.getElementById('cover-lightbox-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'cover-lightbox-modal';
        modal.style.zIndex = '125';
        modal.className = 'cover-lightbox-backdrop fixed inset-0 hidden items-center justify-center backdrop-blur-md p-5';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.onclick = () => closeCoverLightbox();
        modal.innerHTML = `
          <div class="relative max-w-md w-full flex flex-col items-center gap-3" onclick="event.stopPropagation()">
            <div class="w-full flex items-center justify-between gap-3">
              <p id="cover-lightbox-title" class="text-sm font-bold text-slate-100 tracking-wide truncate"></p>
              <button type="button" onclick="closeCoverLightbox()" class="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center flex-shrink-0 transition-colors" aria-label="Close">
                <i data-lucide="x" class="w-4 h-4"></i>
              </button>
            </div>
            <img id="cover-lightbox-img" src="" class="w-full aspect-square rounded-2xl object-cover shadow-2xl border border-white/15" />
          </div>
        `;
        document.body.appendChild(modal);
      }
      document.getElementById('cover-lightbox-img').src = src;
      document.getElementById('cover-lightbox-title').textContent = title || '';
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      if (window.lucide) scheduleLucideIcons();
    }

    function closeCoverLightbox() {
      const modal = document.getElementById('cover-lightbox-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      }
    }

    let lastMediaPosSync = 0;
    function updateMediaSessionPosition(force = false) {
      if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
      const now = Date.now();
      if (!force && now - lastMediaPosSync < 4000) return;
      lastMediaPosSync = now;
      try {
        const dur = (audioEl.duration && isFinite(audioEl.duration)) ? audioEl.duration : (playingQueue[currentIndex]?.duration || 0);
        if (dur > 0) {
          navigator.mediaSession.setPositionState({
            duration: dur,
            playbackRate: audioEl.playbackRate || 1,
            position: Math.min(dur, Math.max(0, audioEl.currentTime || 0))
          });
        }
      } catch(e) {}
    }

    function openQuickSearch() {
      switchTab('search');
      setTimeout(() => {
        const inp = document.getElementById('explore-search-input');
        if (inp) { inp.focus(); inp.select(); }
      }, 60);
    }

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      const isTyping = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
      if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey) && e.shiftKey) {
        e.preventDefault();
        if (typeof openAdminModal === 'function') openAdminModal();
      } else if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        openQuickSearch();
      } else if (e.key === '/' && !isTyping && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        openQuickSearch();
      }
    });

    function updateDocumentTitle(track, playing) {
      const led = document.getElementById('brand-live-led');
      if (led) led.classList.toggle('hidden', !playing);
      if (track && track.title) {
        document.title = playing ? `▶ ${track.title} — ${track.artist} • The Song Drop` : `${track.title} — ${track.artist} • The Song Drop`;
      } else {
        document.title = 'The Song Drop';
      }
    }

    let _lastAmbientUrl = '';
    function updateDynamicAmbientFromCover(coverUrl) {
      if (!coverUrl || coverUrl === _lastAmbientUrl) return;
      _lastAmbientUrl = coverUrl;
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = 16; c.height = 16;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, 16, 16);
            const data = ctx.getImageData(0, 0, 16, 16).data;
            let bestR = 224, bestG = 122, bestB = 56, bestScore = -1;
            let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i], g = data[i + 1], b = data[i + 2];
              const max = Math.max(r, g, b), min = Math.min(r, g, b);
              const luma = 0.299 * r + 0.587 * g + 0.114 * b;
              if (luma < 28 || luma > 230) continue;
              const sat = max === 0 ? 0 : (max - min) / max;
              sumR += r; sumG += g; sumB += b; cnt++;
              const score = sat * (1 - Math.abs(luma - 130) / 140);
              if (score > bestScore) { bestScore = score; bestR = r; bestG = g; bestB = b; }
            }
            const root = document.documentElement.style;
            if (bestScore > 0.18) {
              root.setProperty('--ambient-r', Math.round(bestR));
              root.setProperty('--ambient-g', Math.round(bestG));
              root.setProperty('--ambient-b', Math.round(bestB));
              if (cnt > 0) {
                root.setProperty('--ambient-2-r', Math.round(sumR / cnt));
                root.setProperty('--ambient-2-g', Math.round(sumG / cnt));
                root.setProperty('--ambient-2-b', Math.round(sumB / cnt));
              }
            }
          } catch (e) {}
        };
        img.src = coverUrl;
      } catch (e) {}
    }

    function updateMediaSession(track) {
      updateDocumentTitle(track, isPlaying);
      if (track) {
        if (isBlindTrackActive()) {
          applyBlindPlayerMask(Math.max(0, 30 - Math.floor(audioEl.currentTime || 0)));
          return;
        }
        updateDynamicAmbientFromCover(getTrackCover(track));
      }
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: track.album || 'The Master Vault',
            artwork: [{ src: getTrackCover(track), sizes: '512x512', type: 'image/jpeg' }]
          });
          navigator.mediaSession.setActionHandler('play', () => {
            if (!isPlaying) togglePlay();
          });
          navigator.mediaSession.setActionHandler('pause', () => {
            if (isPlaying) togglePlay();
          });
          navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
          navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
          navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
          navigator.mediaSession.setActionHandler('seekto', (details) => {
            if (details && typeof details.seekTime === 'number' && isFinite(audioEl.duration)) {
              audioEl.currentTime = Math.min(audioEl.duration, Math.max(0, details.seekTime));
              updateMediaSessionPosition(true);
            }
          });
          navigator.mediaSession.setActionHandler('seekbackward', (details) => {
            const offset = (details && details.seekOffset) || 10;
            audioEl.currentTime = Math.max(0, (audioEl.currentTime || 0) - offset);
            updateMediaSessionPosition(true);
          });
          navigator.mediaSession.setActionHandler('seekforward', (details) => {
            const offset = (details && details.seekOffset) || 10;
            const dur = isFinite(audioEl.duration) ? audioEl.duration : (audioEl.currentTime || 0) + offset;
            audioEl.currentTime = Math.min(dur, (audioEl.currentTime || 0) + offset);
            updateMediaSessionPosition(true);
          });
          updateMediaSessionPosition(true);
        } catch(e) {}
      }
    }

    let consecutiveStreamErrors = 0;
    let desktopStudioTab = 'resonance';
    const warmedMsgIds = new Set();

    function prewarmTrack(nextTrack) {
      if (!nextTrack || !nextTrack.message_id || window.location.protocol === 'file:') return;
      const mid = String(nextTrack.message_id);
      if (warmedMsgIds.has(mid)) return;
      warmedMsgIds.add(mid);

      if (nextTrack.cover_url) {
        const img = new Image();
        img.src = getTrackCover(nextTrack);
      }

      fetch(`/api/stream?msg_id=${mid}&warm=1`, { priority: 'low' })
        .then(() => fetch(`/api/stream?msg_id=${mid}&f=audio.mp3`, {
          headers: { 'Range': 'bytes=0-262143' },
          priority: 'low'
        }))
        .catch(() => {});
    }

    function warmTrackById(trackId) {
      if (!trackId || window.location.protocol === 'file:') return;
      const t = allTracks.find(x => x.id === trackId);
      if (!t || !t.message_id) return;
      const mid = String(t.message_id);
      if (warmedMsgIds.has(mid)) return;
      warmedMsgIds.add(mid);
      fetch(`/api/stream?msg_id=${mid}&warm=1`, { priority: 'high' }).catch(() => {});
    }

    function prewarmNextTrack() {
      if (!playingQueue || playingQueue.length <= 1) return;
      const nextIdx = (currentIndex + 1) % playingQueue.length;
      if (nextIdx !== currentIndex) prewarmTrack(playingQueue[nextIdx]);
    }

    let activeOfflineBlobUrl = null;

    async function loadTrack(track) {
      if (typeof cinemaPlayer !== 'undefined' && cinemaPlayer && typeof cinemaPlayer.pauseVideo === 'function') {
        try { cinemaPlayer.pauseVideo(); updateCinemaPlayUi(false); } catch (_) {}
      }
      const myToken = ++currentLoadToken;
      const streamUrl = `/api/stream?msg_id=${track.message_id}&f=audio.mp3`;

      clearInterval(simTimer);
      usingRealAudio = true;
      currentSeconds = 0;
      recordRecentTrack(track);

      if (activeOfflineBlobUrl) {
        try { URL.revokeObjectURL(activeOfflineBlobUrl); } catch(e) {}
        activeOfflineBlobUrl = null;
      }

      let playPromise;
      if (offlineTrackIds.has(String(track.id))) {
        const offlineBlob = await getOfflineAudioBlob(track.id);
        if (myToken !== currentLoadToken) return;
        if (offlineBlob) {
          activeOfflineBlobUrl = URL.createObjectURL(offlineBlob);
          audioEl.src = activeOfflineBlobUrl;
        } else {
          audioEl.src = streamUrl;
        }
        playPromise = audioEl.play();
      } else {
        // Start playback synchronously on user tap before any DOM rebuilds (Critical for iOS 15!)
        audioEl.src = streamUrl;
        playPromise = audioEl.play();
      }

      hideToast();
      const coverSrc = getTrackCover(track);
      document.getElementById('mini-cover').src = coverSrc;
      document.getElementById('mini-title').textContent = track.title;
      document.getElementById('mini-artist').textContent = track.artist;

      document.getElementById('fs-artwork').src = coverSrc;

      updateFsTitleMarquee(track.title);
      updateMiniTitleMarquee(track.title);
      document.getElementById('fs-artist').innerHTML = splitArtists(track.artist).map(a =>
        `<span onclick="closeFullScreenPlayer(); navigateTo('artist', '${safeEnc(a)}')" class="hover:text-white hover:underline cursor-pointer">${escHtml(a)}</span>`
      ).join('<span class="text-slate-500">, </span>');
      const albumEl = document.getElementById('fs-album');
      if (albumEl) albumEl.textContent = track.album || '';

      renderFSTags(track);
      updateDownloadStateForCurrentTrack();
      const primaryG = (track.genres && track.genres[0]) || '';

      document.getElementById('fs-curr-time').textContent = '00:00';
      document.getElementById('fs-total-time').textContent = track.duration_formatted;
      document.getElementById('mini-progress-bar').style.width = '0%';
      document.getElementById('fs-progress-bar').style.width = '0%';
      const fsTgEl = document.getElementById('fs-tg-link');
      if (fsTgEl) fsTgEl.href = '#';
      const visPls = visiblePlaylists(track.playlists);
      const activePl = (playingSourcePlaylist && visPls.includes(playingSourcePlaylist))
        ? playingSourcePlaylist
        : (visPls.find(pl => !isHighlightPl(pl) && !/^(\d{4}s?|80s|90s|2000s|Classics)/i.test(pl)) || visPls[0]);
      const fsHeaderSub = playingSourceLabel
        ? playingSourceLabel.toUpperCase()
        : ((activePl && plConfig[activePl] && plConfig[activePl].col) ? plConfig[activePl].col.toUpperCase() : 'SONG DROP');
      document.getElementById('fs-header-subtitle').textContent = fsHeaderSub;
      try { localStorage.setItem('poabm_last_track', track.id); } catch(e) {}
      recordShufflePlay(track);
      savePlaybackState();

      const genreColors = {
        'Neo-Classical': '#0284c7',
        'Post-Rock & Ambient': '#6366f1',
        'Indie Rock': '#d97706',
        'Alternative': '#8b5cf6',
        'Electronic': '#06b6d4',
        'Hip-Hop Hustle': '#ec4899',
        'Folk & Acoustic': '#eab308'
      };
      const fallbackColor = genreColors[primaryG] || '#334155';
      sampleImageDominantColor(coverSrc, fallbackColor, (col) => {
        if (myToken === currentLoadToken) updateAmbientGlow(col);
      });

      renderQueuePanel();
      const activeStudioMode = (window.innerWidth >= 1024 && fsPanelMode === 'art') ? desktopStudioTab : fsPanelMode;
      if (activeStudioMode === 'lyrics') loadTrackLyrics(track);
      else resetLyricsPanel();
      if (activeStudioMode === 'resonance') {
        const inEchoes = (typeof currentResonanceQueue !== 'undefined') && currentResonanceQueue.some(item => item.id === track.id);
        if (inEchoes) updateResonanceListActiveState();
        else renderResonancePanel(track);
      }
      updateHeartIcons(track.id);
      updateMediaSession(track);
      setLoadingSpinner(true);

      isPlaying = true;
      updatePlayIcons();
      refreshCurrentView();

      try {
        await playPromise;
        if (myToken !== currentLoadToken) return;
        setLoadingSpinner(false);
        setTimeout(() => { if (myToken === currentLoadToken) prewarmNextTrack(); }, 400);
      } catch (err) {
        if (myToken !== currentLoadToken) return;
        if (err && err.name === 'AbortError') return;

        // Offline local file:// preview fallback
        if (window.location.protocol === 'file:') {
          setLoadingSpinner(false);
          if (track.preview_url) {
            audioEl.src = track.preview_url;
            audioEl.play().catch(() => { if (myToken === currentLoadToken) fallbackToSim(track); });
          } else {
            fallbackToSim(track);
          }
          return;
        }

        if (err && err.name === 'NotAllowedError') {
          setLoadingSpinner(false);
          isPlaying = false;
          updatePlayIcons();
          showToast("Tap Play button to start audio.");
          return;
        }

        try {
          const check = await fetch(streamUrl, { method: 'HEAD' });
          if (myToken !== currentLoadToken) return;
          if (check.status === 413) {
            setLoadingSpinner(false);
            isPlaying = false;
            updatePlayIcons();
            showToast("Master track >20MB requires Telegram app or Bot API server.", () => sendCurrentTrackToTelegram(), "Send to Chat");
            return;
          }
        } catch(e) {}

        if (myToken !== currentLoadToken) return;
        setLoadingSpinner(false);
        isPlaying = false;
        updatePlayIcons();
        const errCode = audioEl.error ? ('E' + audioEl.error.code) : (err && err.name ? err.name : 'ERR');
        showToast(`Could not stream track directly (${errCode}).`, () => sendCurrentTrackToTelegram(), "Send to Chat");
      }
    }

    function fallbackToSim(track) {
      usingRealAudio = false;
      startSimTimer(track.duration);
    }

    let isBuffering = false;
    function setLoadingSpinner(show) {
      isBuffering = show;
      document.getElementById('mini-loading-spinner').classList.toggle('hidden', !show);
      const fsSpin = document.getElementById('fs-loading-spinner');
      const fsIcon = document.getElementById('fs-play-icon');
      if (fsSpin && fsIcon) {
        fsSpin.classList.toggle('hidden', !show);
        fsIcon.classList.toggle('hidden', show);
      }
    }

    const warmedIds = new Set();
    function warmTrack(msgId) {
      if (!msgId || warmedIds.has(msgId)) return;
      warmedIds.add(msgId);
      fetch(`/api/stream?msg_id=${msgId}&warm=1`).catch(() => {});
    }

    function prewarmUpcoming() {
      if (playingQueue.length <= 1) return;
      const n2 = playingQueue[(currentIndex + 2) % playingQueue.length];
      if (n2 && n2.message_id && !warmedMsgIds.has(n2.message_id)) {
        setTimeout(() => prewarmTrack(n2), 800);
      }
    }

    audioEl.addEventListener('playing', () => {
      setLoadingSpinner(false);
      if (!isPlaying) {
        isPlaying = true;
        updatePlayIcons();
        refreshCurrentView();
      }
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {} }
      prewarmUpcoming();
      updateDocumentTitle(playingQueue[currentIndex], true);
      updateMediaSessionPosition(true);
      startHaloLoop();
    });
    audioEl.addEventListener('pause', () => {
      if (isPlaying && !audioEl.ended) {
        isPlaying = false;
        updatePlayIcons();
        refreshCurrentView();
      }
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {} }
      updateDocumentTitle(playingQueue[currentIndex], false);
      updateMediaSessionPosition(true);
    });
    audioEl.addEventListener('canplay', () => setLoadingSpinner(false));
    audioEl.addEventListener('seeked', () => { setLoadingSpinner(false); updateMediaSessionPosition(true); });
    audioEl.addEventListener('waiting', () => setLoadingSpinner(true));
    audioEl.addEventListener('timeupdate', () => {
      if (!usingRealAudio || !isPlaying || isScrubbing) return;
      const cur = audioEl.currentTime;
      const dur = (audioEl.duration && isFinite(audioEl.duration)) ? audioEl.duration : (playingQueue[currentIndex]?.duration || 210);
      const pct = Math.min(100, (cur / dur) * 100);
      document.getElementById('mini-progress-bar').style.width = pct + '%';
      document.getElementById('fs-progress-bar').style.width = pct + '%';
      if (cur >= 12) consecutiveQuickSkips = 0;
      if (cur >= 20 && playingQueue[currentIndex]) recordTastePlay(playingQueue[currentIndex]);
      document.getElementById('fs-curr-time').textContent = formatSeconds(cur);
      if (audioEl.duration && isFinite(audioEl.duration)) {
        const rem = Math.max(0, audioEl.duration - cur);
        document.getElementById('fs-total-time').textContent = showRemainingTime ? `-${formatSeconds(rem)}` : formatSeconds(audioEl.duration);
      }
      updateMediaSessionPosition(false);
      const lyricsVisible = fsPanelMode === 'lyrics' || (window.innerWidth >= 1024 && desktopStudioTab === 'lyrics');
      if (lyricsVisible) syncActiveLyricLine(cur);
    });
    audioEl.addEventListener('ended', () => {
      if (sleepMode === 'end') {
        setSleepMode('off');
        isPlaying = false;
        updatePlayIcons();
        refreshCurrentView();
        showToast('Sleep timer stopped playback.');
        return;
      }
      if (repeatMode === 'one') {
        tasteCreditedTrackId = null;
        audioEl.currentTime = 0;
        audioEl.play().catch(() => {});
      } else if (repeatMode === 'off' && currentIndex >= playingQueue.length - 1) {
        isPlaying = false;
        updatePlayIcons();
        refreshCurrentView();
      } else {
        nextTrack();
      }
    });

    let retriedTrackId = null;
    let stallWatchdogTimer = null;

    audioEl.addEventListener('playing', () => {
      consecutiveStreamErrors = 0;
      retriedTrackId = null;
      if (stallWatchdogTimer) { clearTimeout(stallWatchdogTimer); stallWatchdogTimer = null; }
    });

    function scheduleStallRecovery() {
      if (!isPlaying || !usingRealAudio) return;
      if (stallWatchdogTimer) clearTimeout(stallWatchdogTimer);
      stallWatchdogTimer = setTimeout(() => {
        if (isPlaying && usingRealAudio && audioEl.readyState < 3 && navigator.onLine !== false) {
          const pos = audioEl.currentTime || 0;
          const cur = playingQueue[currentIndex];
          if (cur && cur.message_id && !offlineTrackIds.has(String(cur.id))) {
            audioEl.src = `/api/stream?msg_id=${cur.message_id}&f=audio.mp3&r=${Date.now()}`;
            if (pos > 0.5) {
              const restorePos = () => {
                try { audioEl.currentTime = pos; } catch (e) {}
              };
              audioEl.addEventListener('loadedmetadata', restorePos, { once: true });
            }
            audioEl.play().catch(() => {});
          }
        }
      }, 6500);
    }

    audioEl.addEventListener('stalled', scheduleStallRecovery);
    audioEl.addEventListener('waiting', scheduleStallRecovery);

    window.addEventListener('online', () => {
      if (isPlaying && usingRealAudio && audioEl.paused && audioEl.readyState < 3) {
        const cur = playingQueue[currentIndex];
        if (cur) loadTrack(cur);
      }
    });

    audioEl.addEventListener('error', (e) => {
      const cur = playingQueue[currentIndex];
      console.warn('Audio stream error on track:', cur, e);
      // Single self-heal retry on expired Telegram file_path (404) before skipping
      if (cur && cur.message_id && retriedTrackId !== cur.id && !offlineTrackIds.has(String(cur.id))) {
        retriedTrackId = cur.id;
        setTimeout(() => {
          if (playingQueue[currentIndex]?.id === cur.id) {
            audioEl.src = `/api/stream?msg_id=${cur.message_id}&f=audio.mp3&retry=1&_=${Date.now()}`;
            audioEl.play().catch(() => {});
          }
        }, 450);
        return;
      }
      consecutiveStreamErrors++;
      if (consecutiveStreamErrors <= 3 && playingQueue.length > 1) {
        showToast(`Stream unavailable • Skipping (${consecutiveStreamErrors}/3)...`);
        setTimeout(() => { nextTrack(); }, 1300);
      } else {
        setLoadingSpinner(false);
        isPlaying = false;
        updatePlayIcons();
        showToast('Audio stream offline or unavailable.', () => sendCurrentTrackToTelegram(), 'Send to Chat');
      }
    });

    function startSimTimer(totalSec) {
      const safeDur = totalSec > 0 ? totalSec : 210;
      clearInterval(simTimer);
      simTimer = setInterval(() => {
        currentSeconds++;
        if (currentSeconds > safeDur) {
          if (repeatMode === 'one') { currentSeconds = 0; }
          else if (repeatMode === 'off' && currentIndex >= playingQueue.length - 1) {
            clearInterval(simTimer);
            isPlaying = false;
            updatePlayIcons();
            refreshCurrentView();
            return;
          } else {
            nextTrack();
            return;
          }
        }
        const pct = (currentSeconds / safeDur) * 100;
        document.getElementById('mini-progress-bar').style.width = pct + '%';
        document.getElementById('fs-progress-bar').style.width = pct + '%';
        document.getElementById('fs-curr-time').textContent = formatSeconds(currentSeconds);
      }, 1000);
    }


    function togglePlay() {
      haptic('light');
      if (playingQueue.length === 0) return;
      const track = playingQueue[currentIndex];
      // If nothing has been loaded into audio element yet, load & stream it!
      if (!audioEl.getAttribute('src') && !isPlaying) {
        loadTrack(track);
        return;
      }
      isPlaying = !isPlaying;
      if (isPlaying) {
        if (typeof cinemaPlayer !== 'undefined' && cinemaPlayer && typeof cinemaPlayer.pauseVideo === 'function') {
          try { cinemaPlayer.pauseVideo(); updateCinemaPlayUi(false); } catch (_) {}
        }
        if (usingRealAudio) {
          if (audioEl.error) { loadTrack(track); return; }
          audioEl.play().catch(() => {
            if (window.location.protocol === 'file:') fallbackToSim(track);
            else { isPlaying = false; updatePlayIcons(); showToast("Playback blocked — tap Play again."); }
          });
        } else {
          startSimTimer(track.duration);
        }
      } else {
        if (usingRealAudio) audioEl.pause();
        else clearInterval(simTimer);
      }
      updatePlayIcons();
      refreshCurrentView();
    }

    function updatePlayIcons() {
      [document.getElementById('btn-mini-play-icon'), document.getElementById('fs-play-icon')].forEach(icon => {
        if (icon) icon.setAttribute('data-lucide', isPlaying ? 'pause' : 'play');
      });

      const sleeve = document.getElementById('fs-sleeve-box');
      const glow = document.getElementById('fs-art-glow');
      if (sleeve) {
        sleeve.classList.toggle('scale-100', isPlaying);
        sleeve.classList.toggle('scale-[0.95]', !isPlaying);
        sleeve.classList.toggle('opacity-100', isPlaying);
        sleeve.classList.toggle('opacity-90', !isPlaying);
      }
      if (glow) {
        glow.classList.toggle('opacity-45', isPlaying);
        glow.classList.toggle('opacity-25', !isPlaying);
        glow.classList.toggle('scale-125', isPlaying);
        glow.classList.toggle('scale-105', !isPlaying);
      }

      if (typeof syncHomePlayStates === 'function') syncHomePlayStates();
      scheduleLucideIcons();
      const fsIcon = document.getElementById('fs-play-icon');
      if (fsIcon) fsIcon.classList.toggle('hidden', isBuffering);
      if (isPlaying) startHaloLoop();
    }

    // P0 iOS Safety: NEVER route <audio> through AudioContext/createMediaElementSource (causes silent lock-screen/AirPods on iOS Safari!).
    // Drive the reactive breathing aura purely on the GPU using organic sine modulation, gated strictly to visible #fullscreen-player.
    let haloRaf = null;
    function startHaloLoop() {
      const fsEl = document.getElementById('fullscreen-player');
      if (haloRaf || !fsEl || fsEl.classList.contains('translate-y-full') || document.hidden || !isPlaying) return;
      const glow = document.getElementById('fs-art-glow');
      const tick = (ts) => {
        if (!isPlaying || !fsEl || fsEl.classList.contains('translate-y-full') || document.hidden) {
          haloRaf = null;
          if (glow) { glow.style.transform = ''; glow.style.opacity = ''; }
          return;
        }
        if (glow) {
          const energy = 0.28 + 0.22 * Math.sin(ts / 680) + 0.08 * Math.cos(ts / 1120);
          const sc = (0.98 + energy * 0.28).toFixed(3);
          const op = (0.26 + energy * 0.44).toFixed(2);
          glow.style.transform = `scale(${sc})`;
          glow.style.opacity = op;
        }
        haloRaf = requestAnimationFrame(tick);
      };
      haloRaf = requestAnimationFrame(tick);
    }

    let consecutiveQuickSkips = 0;
    function nextTrack() {
      haptic('light');
      if (playingQueue.length === 0) return;
      const prevCur = playingQueue[currentIndex];
      if (usingRealAudio && isPlaying && audioEl.currentTime > 0.15 && audioEl.currentTime < 18) {
        recordTasteSkip(prevCur);
        consecutiveQuickSkips++;
      } else {
        consecutiveQuickSkips = 0;
      }
      // Smart Radio 2-Skip Pivot: swap in a fresh genre/room when user skips 2 tracks quickly
      if (consecutiveQuickSkips >= 2 && isShuffle && playingQueue.length > 5 && prevCur) {
        const avoidGenre = (prevCur.genres && prevCur.genres[0]) || '';
        const avoidRoom = (prevCur.playlists || []).find(p => !isHighlightPl(p)) || '';
        let pivotIdx = -1;
        for (let off = 2; off < Math.min(40, playingQueue.length); off++) {
          const idx = (currentIndex + off) % playingQueue.length;
          const cand = playingQueue[idx];
          const g = (cand.genres && cand.genres[0]) || '';
          const r = (cand.playlists || []).find(p => !isHighlightPl(p)) || '';
          if ((avoidGenre && g !== avoidGenre) || (avoidRoom && r !== avoidRoom)) { pivotIdx = idx; break; }
        }
        if (pivotIdx !== -1) {
          consecutiveQuickSkips = 0;
          const nextPos = (currentIndex + 1) % playingQueue.length;
          const picked = playingQueue[pivotIdx];
          playingQueue[pivotIdx] = playingQueue[nextPos];
          playingQueue[nextPos] = picked;
          currentIndex = nextPos;
          showToast('Shifting vibe…');
          loadTrack(playingQueue[currentIndex]);
          return;
        }
      }
      if (currentIndex < playingQueue.length - 1) {
        currentIndex++;
      } else if (isShuffle && playingQueue.length > 2) {
        const lastTrack = playingQueue[currentIndex];
        playingQueue = shuffleArray(originalQueue.length ? originalQueue : playingQueue, lastTrack);
        currentIndex = 0;
        renderQueuePanel();
      } else {
        currentIndex = 0;
      }
      loadTrack(playingQueue[currentIndex]);
    }
    function prevTrack() {
      haptic('light');
      if (playingQueue.length === 0) return;
      if (usingRealAudio && audioEl.currentTime > 4) {
        audioEl.currentTime = 0;
        return;
      }
      currentIndex = (currentIndex > 0) ? currentIndex - 1 : playingQueue.length - 1;
      loadTrack(playingQueue[currentIndex]);
    }
    function toggleShuffle() {
      haptic('light');
      isShuffle = !isShuffle;
      localStorage.setItem('poabm_shuffle', String(isShuffle));
      const currentTrack = playingQueue[currentIndex];
      if (isShuffle && currentTrack) {
        const rest = originalQueue.filter(t => t.id !== currentTrack.id);
        playingQueue = [currentTrack, ...shuffleArray(rest, currentTrack)];
        currentIndex = 0;
      } else if (!isShuffle && originalQueue.length > 0 && currentTrack) {
        playingQueue = [...originalQueue];
        const idx = playingQueue.findIndex(t => t.id === currentTrack.id);
        currentIndex = idx !== -1 ? idx : 0;
      }
      updateShuffleRepeatUI();
      renderQueuePanel();
      savePlaybackState();
      prewarmNextTrack();
    }
    function toggleRepeat() {
      haptic('light');
      const modes = ['off', 'all', 'one'];
      repeatMode = modes[(modes.indexOf(repeatMode) + 1) % modes.length];
      localStorage.setItem('poabm_repeat', repeatMode);
      updateShuffleRepeatUI();
    }
    let isScrubbing = false;
    let scrubTargetTime = 0;

    function getScrubTarget(e) {
      const container = e.currentTarget;
      if (!container) return { pct: 0, targetTime: 0 };
      const rect = container.getBoundingClientRect();
      const clientX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const t = playingQueue[currentIndex];
      const safeDur = (usingRealAudio && audioEl.duration && isFinite(audioEl.duration))
        ? audioEl.duration
        : ((t && t.duration > 0) ? t.duration : 210);
      return { pct, targetTime: pct * safeDur };
    }

    function startScrubbing(e) {
      isScrubbing = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      const thumb = document.getElementById('fs-progress-thumb');
      if (thumb) thumb.classList.add('scale-125');
      const ct = document.getElementById('fs-curr-time');
      if (ct) ct.classList.add('text-amber-300', 'font-bold', 'scale-105');

      const res = getScrubTarget(e);
      scrubTargetTime = res.targetTime;
      applyScrubVisuals(res.pct, res.targetTime);
    }

    function updateScrubbing(e) {
      if (!isScrubbing) return;
      const res = getScrubTarget(e);
      scrubTargetTime = res.targetTime;
      // ONLY update the visual bar while dragging! Do NOT set audioEl.currentTime here to prevent stutter!
      applyScrubVisuals(res.pct, res.targetTime);
    }

    function applyScrubVisuals(pct, targetTime) {
      const pctStr = (pct * 100) + '%';
      const miniPb = document.getElementById('mini-progress-bar');
      const fsPb = document.getElementById('fs-progress-bar');
      const fsCt = document.getElementById('fs-curr-time');
      if (miniPb) miniPb.style.width = pctStr;
      if (fsPb) fsPb.style.width = pctStr;
      if (fsCt) fsCt.textContent = formatSeconds(targetTime);
      if (fsPanelMode === 'lyrics') syncActiveLyricLine(targetTime);
    }

    function stopScrubbing(e) {
      if (!isScrubbing) return;
      isScrubbing = false;
      const thumb = document.getElementById('fs-progress-thumb');
      if (thumb) thumb.classList.remove('scale-125');
      const ct = document.getElementById('fs-curr-time');
      if (ct) ct.classList.remove('text-amber-300', 'font-bold', 'scale-105');

      // Now apply seek ONCE on release - completely silent and stutter-free!
      if (usingRealAudio && audioEl.readyState >= 1) {
        audioEl.currentTime = scrubTargetTime;
        updateMediaSessionPosition(true);
      } else {
        currentSeconds = Math.floor(scrubTargetTime);
      }
    }

    function seekAudio(e) {
      const res = getScrubTarget(e);
      scrubTargetTime = res.targetTime;
      applyScrubVisuals(res.pct, res.targetTime);
      isScrubbing = true;
      stopScrubbing(e);
    }
    function formatSeconds(sec) {
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    }

    async function sendCurrentTrackToTelegram() {
      const track = playingQueue[currentIndex];
      if (!track) return;
      if (!tg || !tg.initData) {
        showToast("Open this Mini App inside Telegram to receive files in your chat.");
        return;
      }
      showToast("Sending track to your Telegram chat...");
      try {
        const res = await fetch('/api/send-track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg_id: track.message_id, initData: tg.initData })
        });
        const data = await res.json();
        showToast(data.ok ? "Sent to your Telegram chat!" : (data.error || "Could not send file."));
      } catch (e) {
        showToast("Network error while sending file.");
      }
    }

    let offlineTrackIds = new Set(JSON.parse(localStorage.getItem('poabm_downloaded_tracks') || '[]'));
    let isBulkDownloading = false;

    function openOfflineDB() {
      return new Promise((resolve) => {
        if (!window.indexedDB) return resolve(null);
        const req = indexedDB.open('songdrop_offline_db', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
    }

    async function initOfflineIndex() {
      const db = await openOfflineDB();
      if (!db) return;
      return new Promise((resolve) => {
        const tx = db.transaction('tracks', 'readonly');
        const req = tx.objectStore('tracks').getAllKeys();
        req.onsuccess = () => {
          offlineTrackIds = new Set((req.result || []).map(String));
          try { localStorage.setItem('poabm_downloaded_tracks', JSON.stringify([...offlineTrackIds])); } catch(e) {}
          updateDownloadStateForCurrentTrack();
          resolve();
        };
        req.onerror = () => resolve();
      });
    }

    async function getOfflineAudioBlob(trackId) {
      const db = await openOfflineDB();
      if (!db) return null;
      return new Promise((resolve) => {
        const tx = db.transaction('tracks', 'readonly');
        const req = tx.objectStore('tracks').get(String(trackId));
        req.onsuccess = () => resolve(req.result && req.result.blob ? req.result.blob : null);
        req.onerror = () => resolve(null);
      });
    }

    async function saveOfflineTrackRecord(record) {
      const db = await openOfflineDB();
      if (!db) return false;
      return new Promise((resolve) => {
        const tx = db.transaction('tracks', 'readwrite');
        tx.objectStore('tracks').put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    }

    async function deleteOfflineTrack(trackId) {
      const db = await openOfflineDB();
      if (db) {
        await new Promise((resolve) => {
          const tx = db.transaction('tracks', 'readwrite');
          tx.objectStore('tracks').delete(String(trackId));
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
      offlineTrackIds.delete(String(trackId));
      try { localStorage.setItem('poabm_downloaded_tracks', JSON.stringify([...offlineTrackIds])); } catch(e) {}
      updateDownloadStateForCurrentTrack();
      if (currentView === 'library' && currentLibTab === 'downloads') renderDownloadsTab();
      showToast('Removed offline copy.');
    }

    async function clearAllOfflineTracks() {
      openInAppDialog({
        title: 'Clear Offline Downloads',
        bodyHtml: '<p class="text-xs text-slate-300">Remove all offline downloaded songs from this device?</p>',
        actionsHtml: `
          <button onclick="closeInAppDialog()" class="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold">Cancel</button>
          <button onclick="confirmClearAllOfflineTracks()" class="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold">Clear All</button>
        `
      });
    }

    async function confirmClearAllOfflineTracks() {
      closeInAppDialog();
      const db = await openOfflineDB();
      if (db) {
        await new Promise((resolve) => {
          const tx = db.transaction('tracks', 'readwrite');
          tx.objectStore('tracks').clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
      offlineTrackIds.clear();
      try { localStorage.setItem('poabm_downloaded_tracks', '[]'); } catch(e) {}
      updateDownloadStateForCurrentTrack();
      if (currentView === 'library' && currentLibTab === 'downloads') renderDownloadsTab();
      showToast('All offline downloads cleared.');
    }

    function updateDownloadStateForCurrentTrack() {
      const track = playingQueue[currentIndex];
      if (!track) return;
      const isDownloaded = offlineTrackIds.has(String(track.id));

      const headerBtn = document.getElementById('fs-header-download-btn');
      const headerIcon = document.getElementById('fs-header-download-icon');

      if (isDownloaded) {
        if (headerBtn) {
          headerBtn.className = 'touch-target w-10 h-10 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 transition-all flex items-center justify-center shadow-[0_0_12px_rgba(52,211,153,0.25)]';
          headerBtn.title = 'Offline Ready (Tap to remove)';
          if (headerIcon) headerIcon.setAttribute('data-lucide', 'check-circle-2');
        }
      } else {
        if (headerBtn) {
          headerBtn.className = 'touch-target w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/10 text-slate-300 hover:text-emerald-400 border border-white/10 transition-all flex items-center justify-center';
          headerBtn.title = 'Save Offline';
          if (headerIcon) headerIcon.setAttribute('data-lucide', 'download');
        }
      }
      scheduleLucideIcons();
    }

    async function downloadTrackOffline(track, silent = false) {
      if (!track || !track.message_id) return false;
      const tid = String(track.id);
      if (offlineTrackIds.has(tid)) return true;

      if (!silent) showToast(`Downloading offline: ${track.title} (0%)...`);
      try {
        if (navigator.storage && navigator.storage.persist) {
          navigator.storage.persist().catch(() => {});
        }
        const res = await fetch(`/api/stream?msg_id=${track.message_id}&f=audio.mp3`);
        if (!res.ok) throw new Error('Stream unavailable');

        const total = parseInt(res.headers.get('Content-Length') || '0', 10);
        const chunks = [];
        let loaded = 0;
        const reader = res.body ? res.body.getReader() : null;
        if (reader) {
          let lastPct = -1;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            loaded += value.byteLength;
            if (!silent && total > 0) {
              const pct = Math.min(99, Math.round((loaded / total) * 100));
              if (pct >= lastPct + 15) {
                lastPct = pct;
                showToast(`Downloading offline: ${track.title} (${pct}%)...`);
              }
            }
          }
        }
        const blob = reader ? new Blob(chunks, { type: res.headers.get('Content-Type') || 'audio/mpeg' }) : await res.blob();
        if (!blob || blob.size < 1024) throw new Error('Empty audio');

        await saveOfflineTrackRecord({
          id: tid,
          message_id: track.message_id,
          blob,
          size: blob.size,
          cachedAt: Date.now()
        });

        // Cache cover & lyrics in background for full offline playback
        fetch(getTrackCover(track)).catch(() => {});
        if (track.artist && track.title) {
          fetch(`/api/lyrics?artist=${encodeURIComponent(track.artist)}&title=${encodeURIComponent(track.title)}&duration=${Math.round(track.duration || 0)}`).catch(() => {});
        }

        offlineTrackIds.add(tid);
        try { localStorage.setItem('poabm_downloaded_tracks', JSON.stringify([...offlineTrackIds])); } catch(e) {}
        updateDownloadStateForCurrentTrack();
        if (currentView === 'library' && currentLibTab === 'downloads') renderDownloadsTab();
        if (!silent) showToast(`Offline Ready: ${track.artist} — ${track.title}`);
        return true;
      } catch (e) {
        if (!silent) showToast(`Offline download failed: ${track.title}`);
        return false;
      }
    }

    async function downloadCurrentTrackAudio() {
      const track = playingQueue[currentIndex];
      if (!track) return;
      haptic('medium');
      if (offlineTrackIds.has(String(track.id))) {
        await deleteOfflineTrack(track.id);
        return;
      }
      await downloadTrackOffline(track, false);
    }

    async function downloadCurrentPlaylistOffline() {
      if (isBulkDownloading) {
        isBulkDownloading = false;
        showToast('Stopping playlist download...');
        return;
      }
      const list = (viewTracks && viewTracks.length ? viewTracks : (currentPlaylistAllTracks || [])).filter(t => t && t.message_id && !offlineTrackIds.has(String(t.id)));
      if (list.length === 0) {
        showToast('All tracks in this view are already offline!');
        return;
      }
      if (list.length > 20 && typeof openInAppDialog === 'function') {
        const ok = await openInAppDialog({
          title: 'Download Room Offline?',
          message: `This will cache ${list.length} audio tracks (~${Math.round(list.length * 4.5)} MB) for offline listening.`,
          confirmText: `Download ${list.length} Tracks`,
          cancelText: 'Cancel'
        });
        if (!ok) return;
      }
      isBulkDownloading = true;
      const btn = document.getElementById('pl-download-all-btn');
      if (btn) btn.classList.add('text-emerald-400', 'animate-pulse');

      let done = 0;
      for (const tr of list) {
        if (!isBulkDownloading) break;
        done++;
        showToast(`Offline Playlist: ${done}/${list.length} — ${tr.title}`);
        await downloadTrackOffline(tr, true);
      }
      isBulkDownloading = false;
      if (btn) btn.classList.remove('text-emerald-400', 'animate-pulse');
      showToast(`Playlist offline sync complete (${done}/${list.length})`);
    }

    let toastTimer = null;
    function showToast(msg, actionCb = null, actionLabel = "Action") {
      const banner = document.getElementById('toast-banner');
      if (!banner) return;
      const msgEl = document.getElementById('toast-msg');
      if (msgEl) msgEl.textContent = msg;
      const btn = document.getElementById('toast-action-btn');
      if (btn) {
        if (actionCb) {
          btn.textContent = actionLabel;
          btn.onclick = () => { hideToast(); actionCb(); };
          btn.classList.remove('hidden');
        } else {
          btn.classList.add('hidden');
        }
      }
      banner.classList.remove('opacity-0', '-translate-y-3', 'pointer-events-none');
      banner.classList.add('opacity-100', 'translate-y-0');
      if (actionCb) banner.classList.remove('pointer-events-none');

      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        hideToast();
      }, actionCb ? 5000 : 2200);
    }

    function hideToast() {
      const banner = document.getElementById('toast-banner');
      if (!banner) return;
      banner.classList.add('opacity-0', '-translate-y-3', 'pointer-events-none');
      banner.classList.remove('opacity-100', 'translate-y-0');
    }

    function refreshCurrentView() {
      // Zero-thrash targeted active-row sync (never tears down Home/Screening Room or search inputs on Play/Pause!)
      if (currentView === 'playlist') syncPlaylistRowStates();
      else if (currentView === 'artist') syncTrackRowsInContainer(document.getElementById('artist-tracks-list'));
      else if (currentView === 'genre') syncTrackRowsInContainer(document.getElementById('genre-tracks-list'));
      else if (currentView === 'list') syncTrackRowsInContainer(document.getElementById('list-tracks-container'));
      else if (currentView === 'explore') syncTrackRowsInContainer(document.getElementById('explore-results-list'));
      else if (currentView === 'library') syncTrackRowsInContainer(document.getElementById(`lib-content-${currentLibTab}`));
    }




    function renderFSTags(track) {
      const container = document.getElementById('fs-tags-row');
      if (!container || !track) return;
      const visPls = visiblePlaylists(track.playlists || []);
      const allThematic = visPls.filter(pl => !isHighlightPl(pl) && !/^(\d{4}s?|80s|90s|2000s|Classics)$/i.test(pl) && pl !== 'All Vault Tracks');
      const activePl = (playingSourcePlaylist && visPls.includes(playingSourcePlaylist))
        ? playingSourcePlaylist
        : (allThematic[0] || visPls[0]);
      const otherPls = allThematic.filter(pl => pl !== activePl);
      const primaryG = (track.genres && track.genres[0]) || '';

      const pills = [];
      if (activePl) {
        pills.push(`
          <button onclick="closeFullScreenPlayer(); navigateTo('playlist', '${safeEnc(activePl)}')" class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400/15 hover:bg-amber-400/20 text-amber-300 border border-amber-400/25 text-[10px] font-bold uppercase tracking-wider transition-all flex-shrink-0 cursor-pointer max-w-[185px] overflow-hidden" title="Open ${escHtml(activePl)}">
            <i data-lucide="disc-3" class="w-3 h-3 text-amber-400 flex-shrink-0"></i>
            <span class="truncate">${escHtml(activePl)}</span>
          </button>
        `);
      }
      if (primaryG) {
        pills.push(`
          <button onclick="closeFullScreenPlayer(); navigateTo('genre', '${safeEnc(primaryG)}')" class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border border-white/15 text-[10px] font-semibold tracking-wide transition-all flex-shrink-0 cursor-pointer max-w-[165px] overflow-hidden" title="Open Genre: ${escHtml(primaryG)}">
            <span class="truncate">${escHtml(primaryG)}</span>
          </button>
        `);
      }
      if (otherPls.length > 0) {
        pills.push(`
          <button type="button" onclick="openTrackPlaylistsSheet()" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 hover:text-white border border-white/10 text-[10px] font-semibold transition-all flex-shrink-0 cursor-pointer" title="View all ${allThematic.length} playlists">
            <i data-lucide="layers" class="w-2.5 h-2.5 text-amber-300/80"></i>
            <span>${allThematic.length}</span>
          </button>
        `);
      }
      container.innerHTML = pills.join('');
      scheduleLucideIcons();
    }

    function openTrackPlaylistsSheet() {
      const track = playingQueue[currentIndex];
      if (!track) return;
      const visPls = visiblePlaylists(track.playlists || []).filter(pl => !isHighlightPl(pl) && !/^(\d{4}s?|80s|90s|2000s|Classics)$/i.test(pl) && pl !== 'All Vault Tracks');
      if (!visPls.length) return;
      let sheet = document.getElementById('track-playlists-sheet');
      if (!sheet) {
        sheet = document.createElement('div');
        sheet.id = 'track-playlists-sheet';
        sheet.style.zIndex = '125';
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        sheet.className = 'fixed inset-0 hidden items-end sm:items-center justify-center bg-black/75 backdrop-blur-md p-4';
        sheet.style.paddingBottom = 'max(1rem, env(safe-area-inset-bottom, 1rem))';
        sheet.onclick = () => sheet.classList.add('hidden');
        document.body.appendChild(sheet);
      }
      sheet.innerHTML = `
        <div class="obsidian-modal-card w-full max-w-sm rounded-3xl p-5 space-y-3" onclick="event.stopPropagation()">
          <div class="flex items-center justify-between">
            <div>
              <p class="text-[10px] uppercase tracking-widest text-amber-300 font-bold">Appears In</p>
              <h4 class="text-sm font-bold text-white truncate max-w-[240px]">${escHtml(track.title)}</h4>
            </div>
            <button type="button" aria-label="Close" onclick="document.getElementById('track-playlists-sheet').classList.add('hidden')" class="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-slate-300"><i data-lucide="x" class="w-4 h-4"></i></button>
          </div>
          <div class="space-y-1.5 max-h-60 overflow-y-auto">
            ${visPls.map(pl => `
              <button onclick="document.getElementById('track-playlists-sheet').classList.add('hidden'); closeFullScreenPlayer(); navigateTo('playlist', '${safeEnc(pl)}')" class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-left transition-all">
                <span class="text-xs font-semibold text-white">${escHtml(pl)}</span>
                <span class="text-[10px] text-amber-300/90">${escHtml((track.playlist_subfilters && track.playlist_subfilters[pl]) || '')}</span>
              </button>
            `).join('')}
          </div>
        </div>
      `;
      sheet.classList.remove('hidden');
      sheet.classList.add('flex');
      scheduleLucideIcons();
    }

    function shuffleUpcomingQueue() {
      haptic('light');
      if (!playingQueue || currentIndex >= playingQueue.length - 2) {
        showToast('Not enough upcoming tracks to shuffle');
        return;
      }
      const curTrack = playingQueue[currentIndex];
      const playedAndCur = playingQueue.slice(0, currentIndex + 1);
      const upcoming = playingQueue.slice(currentIndex + 1);
      playingQueue = [...playedAndCur, ...shuffleArray(upcoming, curTrack)];
      renderQueuePanel();
      savePlaybackState();
      showToast('Upcoming queue shuffled');
    }

    function clearUpcomingQueue() {
      haptic('medium');
      if (!playingQueue || playingQueue.length <= 1) return;
      playingQueue = [playingQueue[currentIndex]];
      originalQueue = [...playingQueue];
      currentIndex = 0;
      renderQueuePanel();
      showToast('Cleared upcoming tracks');
    }

    function copyCurrentLyrics() {
      haptic('light');
      const body = document.getElementById('fs-lyrics-body');
      if (!body) return;
      const lines = Array.from(body.querySelectorAll('p, div.lyric-line')).map(el => el.textContent.trim()).filter(Boolean);
      const text = (lines.length ? lines.join('\n') : body.innerText || '').trim();
      if (!text || /no lyrics|searching|unavailable/i.test(text)) {
        showToast('No lyrics to copy');
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => showToast('Lyrics copied to clipboard')).catch(() => showToast('Could not copy lyrics'));
      }
    }

    let showRemainingTime = false;
    function toggleTotalTimeMode() {
      showRemainingTime = !showRemainingTime;
      haptic('selection');
      const totalEl = document.getElementById('fs-total-time');
      const cur = playingQueue[currentIndex];
      const dur = (usingRealAudio && audioEl.duration && isFinite(audioEl.duration)) ? audioEl.duration : (cur ? cur.duration : 0);
      const pos = usingRealAudio ? (audioEl.currentTime || 0) : (currentSeconds || 0);
      if (totalEl && dur > 0) {
        totalEl.textContent = showRemainingTime ? `-${formatSeconds(Math.max(0, dur - pos))}` : formatSeconds(dur);
      }
    }

    function renderQueuePanel() {
      const qList = document.getElementById('fs-queue-list');
      const qMeta = document.getElementById('fs-queue-meta');
      if (!playingQueue || playingQueue.length === 0) {
        qMeta.textContent = '0 tracks';
        qList.innerHTML = `<p class="text-xs text-brand-muted text-center py-6">Queue is empty.</p>`;
        return;
      }
      const upcoming = [];
      const remainingCount = repeatMode === 'off' ? (playingQueue.length - currentIndex) : playingQueue.length;
      const maxItems = Math.min(30, Math.max(0, remainingCount));
      for (let offset = 0; offset < maxItems; offset++) {
        const idx = (currentIndex + offset) % playingQueue.length;
        upcoming.push({ idx, t: playingQueue[idx], isNow: offset === 0 });
      }
      qMeta.textContent = `${playingQueue.length} in queue`;
      qList.innerHTML = upcoming.map(({ idx, t, isNow }) => `
        <div onclick="event.stopPropagation(); playQueueIndex(${idx})" class="flex items-center justify-between gap-2.5 p-2 rounded-xl cursor-pointer transition-all ${isNow ? 'bg-amber-400/15 border border-amber-400/30 text-white' : 'hover:bg-white/10 active:bg-white/15 text-slate-300'} group">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            <img decoding="async" loading="lazy" src="${getTrackCover(t)}" class="w-9 h-9 rounded-lg object-cover bg-brand-700 border border-white/10 flex-shrink-0" onerror="this.onerror=null; this.src=getTrackCoverFallback('${safeEnc((t.playlists || []).join(';'))}');">
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold truncate ${isNow ? 'text-amber-300 font-bold' : 'text-white'}">${escHtml(t.title)}</div>
              <div class="text-[11px] text-brand-muted truncate">${escHtml(t.artist)}</div>
            </div>
          </div>
          <span class="text-[10px] ${isNow ? 'text-amber-400 font-bold flex items-center gap-1' : 'text-brand-muted'} flex-shrink-0">${isNow ? '<span class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse"></span>Playing' : t.duration_formatted}</span>
        </div>
      `).join('');
    }

    function playQueueIndex(idx) {
      if (idx < 0 || idx >= playingQueue.length) return;
      haptic('light');
      currentIndex = idx;
      loadTrack(playingQueue[idx]);
    }

    function setFsPanelMode(mode) {
      const isDesktop = window.innerWidth >= 1024;
      if (mode !== 'art') desktopStudioTab = mode;
      const effectivePanel = (isDesktop && mode === 'art') ? desktopStudioTab : mode;
      fsPanelMode = mode;

      if (effectivePanel === 'resonance') {
        const cur = playingQueue[currentIndex];
        renderResonancePanel(cur);
      } else if (effectivePanel === 'queue') {
        renderQueuePanel();
      } else if (effectivePanel === 'lyrics') {
        const cur = playingQueue[currentIndex];
        if (cur && activeLyricsTrackId !== cur.id) loadTrackLyrics(cur);
      }

      const stageWrap = document.getElementById('fs-stage-wrap');
      const panelsWrap = document.getElementById('fs-panels-wrap');
      if (stageWrap) {
        stageWrap.classList.toggle('hidden', !isDesktop && mode !== 'art');
      }
      if (panelsWrap) {
        panelsWrap.classList.toggle('hidden', !isDesktop && mode === 'art');
        panelsWrap.classList.toggle('flex', !isDesktop && mode !== 'art');
      }

      document.getElementById('fs-art-container').classList.toggle('hidden', !isDesktop && mode !== 'art');
      document.getElementById('fs-lyrics-container').classList.toggle('hidden', effectivePanel !== 'lyrics');
      document.getElementById('fs-queue-container').classList.toggle('hidden', effectivePanel !== 'queue');
      const resContainer = document.getElementById('fs-resonance-container');
      if (resContainer) resContainer.classList.toggle('hidden', effectivePanel !== 'resonance');

      // Mobile dock state (unified warm obsidian & amber/ivory)
      const dockMap = [
        ['btn-toggle-resonance', mode === 'resonance'],
        ['btn-toggle-lyrics', mode === 'lyrics'],
        ['btn-toggle-queue', mode === 'queue']
      ];
      dockMap.forEach(([id, active]) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.toggle('bg-amber-400/20', active);
        el.classList.toggle('text-amber-300', active);
        el.classList.toggle('border-amber-400/40', active);
        el.classList.toggle('bg-white/5', !active);
        el.classList.toggle('text-slate-300', !active);
        el.classList.toggle('border-white/5', !active);
      });

      // Desktop studio companion tabs state
      const deskActiveClass = 'bg-amber-400/20 text-amber-300 border-amber-400/30 font-bold';
      ['resonance', 'lyrics', 'queue'].forEach(tab => {
        const dt = document.getElementById(`desk-studio-tab-${tab}`);
        if (!dt) return;
        const active = effectivePanel === tab;
        dt.className = `px-3.5 py-1.5 rounded-xl text-xs transition-all flex items-center gap-1.5 border ${active ? deskActiveClass : 'font-semibold text-slate-400 hover:text-white border-transparent'}`;
      });
    }

    function handleFsBackdropClick(e) {
      if (window.innerWidth >= 1024 || fsPanelMode === 'art') return;
      if (!e.target || !e.target.isConnected) return;
      if (e.target.closest('#fs-stage-wrap, button, a, input, #fs-lyrics-container, #fs-queue-container, #fs-resonance-container, #fs-progress-wrap, #fs-transport-row, #fs-volume-wrap, #fs-bottom-dock')) return;
      haptic('light');
      setFsPanelMode('art');
    }

    function toggleQueueView() {
      haptic('light');
      if (fsPanelMode !== 'queue') renderQueuePanel();
      setFsPanelMode(fsPanelMode === 'queue' ? 'art' : 'queue');
    }

    let currentResonanceQueue = [];

    function getResonanceTracks(targetTrack, limit = 20) {
      if (!targetTrack || !allTracks || allTracks.length === 0) return [];
      const targetIsPersian = isIranianTrack(targetTrack);
      const targetYear = parseInt(targetTrack.release_year || targetTrack.year || 0, 10);
      const targetGenres = new Set((targetTrack.genres || []).map(g => g.toLowerCase()));
      const targetPlaylists = new Set(targetTrack.playlists || []);
      const targetSubMap = (targetTrack.playlist_subfilters && typeof targetTrack.playlist_subfilters === 'object') ? targetTrack.playlist_subfilters : {};
      const targetLegacySub = (targetTrack.sub_filter || '').toLowerCase();
      const targetArtists = new Set(splitArtists(targetTrack.artist || '').map(a => a.toLowerCase()));

      // Strict bidirectional Persian quarantine
      const candidates = allTracks.filter(t => isTrackVisible(t) && t.id !== targetTrack.id && isIranianTrack(t) === targetIsPersian);

      const roomBonus = [40, 18, 8];
      const genreBonus = [18, 10, 6];

      const scored = candidates.map(cand => {
        let score = 0;
        let thematicMatches = 0;
        let eraMatched = false;
        let roomSubMatched = false;
        const candSubMap = (cand.playlist_subfilters && typeof cand.playlist_subfilters === 'object') ? cand.playlist_subfilters : {};

        if (cand.playlists && cand.playlists.length) {
          for (const pl of cand.playlists) {
            if (!targetPlaylists.has(pl)) continue;
            if (isHighlightPl(pl)) {
              if (!eraMatched) {
                score += 10;
                eraMatched = true;
              }
            } else {
              if (thematicMatches < roomBonus.length) {
                score += roomBonus[thematicMatches];
                thematicMatches++;
              }
              const tSf = (targetSubMap[pl] || '').toLowerCase();
              const cSf = (candSubMap[pl] || '').toLowerCase();
              if (!roomSubMatched && tSf && cSf && tSf === cSf) {
                score += 32;
                roomSubMatched = true;
              }
            }
          }
        }

        if (!roomSubMatched && targetLegacySub && cand.sub_filter && cand.sub_filter.toLowerCase() === targetLegacySub) {
          score += 16;
        }

        if (cand.genres && cand.genres.length) {
          let gMatches = 0;
          for (const g of cand.genres) {
            if (targetGenres.has(g.toLowerCase()) && gMatches < genreBonus.length) {
              score += genreBonus[gMatches];
              gMatches++;
            }
          }
        }

        const candArtists = splitArtists(cand.artist || '').map(a => a.toLowerCase());
        const isSameArtist = candArtists.some(a => targetArtists.has(a));
        if (isSameArtist) score += 8;

        const candYear = parseInt(cand.release_year || cand.year || 0, 10);
        if (targetYear > 0 && candYear > 0) {
          const diff = Math.abs(targetYear - candYear);
          if (diff === 0) score += 12;
          else if (diff <= 3) score += 8;
          else if (diff <= 7) score += 4;
          else if (diff > 15) score -= 12;
        }

        // Subtle personal taste signal from songdrop_taste_v1
        const skipCnt = (tasteProfile.skips && tasteProfile.skips[cand.id]) || 0;
        if (skipCnt >= 2) score -= 14;
        const primaryCandArt = candArtists[0] || '';
        if (primaryCandArt && tasteProfile.artists && tasteProfile.artists[primaryCandArt] >= 2) score += 8;

        score += Math.random() * 14;
        return { track: cand, score, candArtists, isSameArtist };
      });

      scored.sort((a, b) => b.score - a.score);

      const artistCounts = {};
      const result = [];
      for (const item of scored) {
        const primaryArt = item.candArtists[0] || (item.track.artist || '').toLowerCase();
        const hitCap = item.candArtists.some(a => (artistCounts[a] || 0) >= 2);
        if (!hitCap && (artistCounts[primaryArt] || 0) < 2) {
          item.candArtists.forEach(a => { artistCounts[a] = (artistCounts[a] || 0) + 1; });
          result.push(item.track);
          if (result.length >= limit) break;
        }
      }

      if (result.length < limit) {
        const usedIds = new Set(result.map(t => t.id));
        const rest = shuffleArray(candidates.filter(c => !usedIds.has(c.id)));
        for (const cand of rest) {
          result.push(cand);
          if (result.length >= limit) break;
        }
      }

      return applySmartArtistSpacing(result);
    }

    let resonanceAnchorTrack = null;

    function toggleResonanceView() {
      haptic('light');
      const currentTrack = playingQueue[currentIndex];
      if (fsPanelMode !== 'resonance' && currentTrack) {
        const inCurrent = currentResonanceQueue.some(item => item.id === currentTrack.id);
        if (!resonanceAnchorTrack || !currentResonanceQueue.length || (resonanceAnchorTrack.id !== currentTrack.id && !inCurrent)) {
          renderResonancePanel(currentTrack);
        } else {
          updateResonanceListActiveState();
        }
      }
      setFsPanelMode(fsPanelMode === 'resonance' ? 'art' : 'resonance');
    }

    function refreshEchoesForCurrentTrack() {
      haptic('medium');
      const cur = playingQueue[currentIndex];
      if (!cur) return;
      renderResonancePanel(cur);
      showToast(`Echoes refreshed for "${cur.title}"`);
    }

    function renderResonancePanel(targetTrack) {
      const listEl = document.getElementById('fs-resonance-list');
      if (!listEl || !targetTrack) return;
      resonanceAnchorTrack = targetTrack;
      const resonanceTracks = getResonanceTracks(targetTrack, 20);
      currentResonanceQueue = resonanceTracks;

      const subEl = document.getElementById('fs-resonance-subtitle');
      if (subEl) subEl.textContent = `Similar to "${targetTrack.title}"`;

      updateResonanceListActiveState();
    }

    function updateResonanceListActiveState() {
      const listEl = document.getElementById('fs-resonance-list');
      if (!listEl || !currentResonanceQueue.length) return;
      const curId = playingQueue[currentIndex]?.id;

      listEl.innerHTML = currentResonanceQueue.map((t, idx) => {
        const cover = getTrackCover(t);
        const isNow = curId === t.id;
        const pl = (t.playlists || []).find(p => !isHighlightPl(p)) || (t.playlists || [])[0] || '';
        return `
          <div onclick="event.stopPropagation(); playTrackFromResonance('${t.id}')" class="flex items-center gap-2.5 p-2 rounded-xl ${isNow ? 'bg-amber-400/15 border border-amber-400/30' : 'hover:bg-white/10 active:bg-white/15'} cursor-pointer transition-colors group">
            <span class="text-[10px] font-mono ${isNow ? 'text-amber-400 font-bold' : 'text-brand-muted'} w-4 text-center group-hover:text-amber-400">${idx + 1}</span>
            <img decoding="async" loading="lazy" src="${cover}" class="w-9 h-9 rounded-lg object-cover bg-brand-700 border border-white/10 flex-shrink-0" onerror="this.onerror=null; this.src=getTrackCoverFallback('${safeEnc((t.playlists || []).join(';'))}');">
            <div class="min-w-0 flex-1">
              <h5 class="text-xs font-semibold ${isNow ? 'text-amber-300 font-bold' : 'text-white'} truncate">${escHtml(t.title)}</h5>
              <p class="text-[10px] text-brand-muted truncate">${escHtml(t.artist)}${pl ? ` • ${escHtml(pl)}` : ''}</p>
            </div>
            ${isNow ? '<span class="text-[10px] font-bold text-amber-400 flex items-center gap-1 flex-shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse"></span>Playing</span>' : '<button class="p-1.5 text-slate-400 group-hover:text-amber-400 transition-colors flex-shrink-0"><i data-lucide="play" class="w-3.5 h-3.5 fill-current"></i></button>'}
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    function playTrackFromResonance(trackId) {
      const t = allTracks.find(item => item.id === trackId);
      if (!t) return;
      haptic('medium');
      const rest = currentResonanceQueue.filter(item => item.id !== t.id);
      originalQueue = [t, ...rest];
      playingQueue = isShuffle ? [t, ...shuffleArray(rest, t)] : [...originalQueue];
      currentIndex = 0;
      loadTrack(playingQueue[0]);
    }


    function playCurrentResonanceQueue() {
      const currentTrack = playingQueue[currentIndex];
      if (!currentTrack) return;
      haptic('medium');
      const resonanceTracks = currentResonanceQueue && currentResonanceQueue.length ? currentResonanceQueue : getResonanceTracks(currentTrack, 20);
      if (!resonanceTracks.length) return;
      playingSourcePlaylist = null;
      playingSourceLabel = `Echoes · ${currentTrack.title}`;
      originalQueue = [...resonanceTracks];
      playingQueue = isShuffle ? shuffleArray([...originalQueue]) : [...originalQueue];
      currentIndex = 0;
      loadTrack(playingQueue[0]);
      renderQueuePanel();
      updateResonanceListActiveState();
      showToast(`Echoes Radio started`);
    }

    const lyricsCache = {};
    let activeLyricsTrackId = null;
    let parsedSyncedLines = [];
    let lastActiveLyricIdx = -1;

    function cleanLyricStr(s) {
      return (s || '').replace(/\s*\((?:feat\.|ft\.|with|remaster(?:ed)?|live|version|cover|explicit|deluxe|bonus)[^)]*\)/gi, '')
        .replace(/\s*\[[^\]]*\]/g, '').trim();
    }

    function parseLRC(lrc) {
      const rows = [];
      for (const raw of (lrc || '').split('\n')) {
        const m = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)/);
        if (!m) continue;
        const time = Number(m[1]) * 60 + Number(m[2]);
        const text = m[3].trim();
        if (text) rows.push({ time, text });
      }
      return rows.sort((a, b) => a.time - b.time);
    }

    function resetLyricsPanel() {
      activeLyricsTrackId = null;
      parsedSyncedLines = [];
      lastActiveLyricIdx = -1;
      const body = document.getElementById('fs-lyrics-body');
      const meta = document.getElementById('fs-lyrics-meta');
      if (body) body.innerHTML = `<button onclick="loadTrackLyrics(playingQueue[currentIndex])" class="text-xs text-slate-300 hover:text-white underline underline-offset-4 py-6">Tap to fetch synced lyrics</button>`;
      if (meta) meta.textContent = 'LRCLIB';
    }

    function seekToLyric(sec) {
      if (!usingRealAudio) return;
      haptic('light');
      audioEl.currentTime = Math.max(0, sec);
      syncActiveLyricLine(sec);
    }

    function renderLyricsResult(entry, track) {
      const body = document.getElementById('fs-lyrics-body');
      const meta = document.getElementById('fs-lyrics-meta');
      activeLyricsTrackId = track.id;
      lastActiveLyricIdx = -1;

      if (entry && entry.syncedLyrics) {
        parsedSyncedLines = parseLRC(entry.syncedLyrics);
        if (parsedSyncedLines.length > 0) {
          meta.textContent = 'Synced';
          body.innerHTML = parsedSyncedLines.map((l, i) =>
            `<p id="lyr-line-${i}" onclick="seekToLyric(${l.time})" class="lyric-line">${escHtml(l.text)}</p>`
          ).join('');
          syncActiveLyricLine(audioEl.currentTime || 0);
          return;
        }
      }
      parsedSyncedLines = [];
      if (entry && entry.plainLyrics) {
        meta.textContent = 'Plain Text';
        body.innerHTML = entry.plainLyrics.split(String.fromCharCode(10)).map(line =>
          `<p class="text-xs sm:text-sm text-slate-300 leading-relaxed py-1">${line.trim() ? escHtml(line) : '&nbsp;'}</p>`
        ).join('');
        return;
      }
      meta.textContent = 'Instrumental • Ambient';
      body.innerHTML = `
        <div class="py-10 px-4 flex flex-col items-center justify-center text-center space-y-3.5 my-auto">
          <div class="flex items-end justify-center gap-1.5 h-12 py-2 px-5 rounded-2xl bg-white/[0.03] border border-white/10 backdrop-blur-md shadow-inner">
            <span class="w-1.5 bg-gradient-to-t from-amber-500 to-amber-300 rounded-full animate-pulse" style="height: 55%; animation-duration: 0.8s;"></span>
            <span class="w-1.5 bg-gradient-to-t from-sky-500 to-sky-300 rounded-full animate-pulse" style="height: 95%; animation-duration: 0.6s;"></span>
            <span class="w-1.5 bg-gradient-to-t from-purple-500 to-indigo-300 rounded-full animate-pulse" style="height: 40%; animation-duration: 1.1s;"></span>
            <span class="w-1.5 bg-gradient-to-t from-amber-400 to-yellow-200 rounded-full animate-pulse" style="height: 80%; animation-duration: 0.7s;"></span>
            <span class="w-1.5 bg-gradient-to-t from-emerald-500 to-teal-300 rounded-full animate-pulse" style="height: 60%; animation-duration: 0.9s;"></span>
            <span class="w-1.5 bg-gradient-to-t from-rose-500 to-pink-300 rounded-full animate-pulse" style="height: 100%; animation-duration: 0.5s;"></span>
            <span class="w-1.5 bg-gradient-to-t from-sky-400 to-cyan-200 rounded-full animate-pulse" style="height: 70%; animation-duration: 0.85s;"></span>
          </div>
          <div class="space-y-1">
            <h4 class="text-xs sm:text-sm font-bold text-white tracking-wide uppercase">Pure Instrumental & Ambient Flow</h4>
            <p class="text-[11px] sm:text-xs text-brand-muted max-w-xs leading-relaxed">No lyric text needed • Immerse in the textures & sonic harmonics of the vault.</p>
          </div>
          <div class="flex items-center gap-2 pt-1">
            <button onclick="setFsPanelMode('resonance')" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/30 text-amber-300 text-xs font-bold transition-all hover:scale-105 active:scale-95 shadow-md">
              <i data-lucide="sparkles" class="w-3.5 h-3.5 text-amber-400"></i>
              <span>Explore 20 Echoes</span>
            </button>
          </div>
        </div>`;
      scheduleLucideIcons();
    }

    function syncActiveLyricLine(sec) {
      if (!parsedSyncedLines.length) return;
      let idx = -1;
      for (let i = 0; i < parsedSyncedLines.length; i++) {
        if (parsedSyncedLines[i].time <= sec + 0.25) idx = i;
        else break;
      }
      if (idx === lastActiveLyricIdx) return;
      if (lastActiveLyricIdx >= 0) {
        const prev = document.getElementById(`lyr-line-${lastActiveLyricIdx}`);
        if (prev) prev.classList.remove('active');
      }
      lastActiveLyricIdx = idx;
      if (idx >= 0) {
        const el = document.getElementById(`lyr-line-${idx}`);
        const body = document.getElementById('fs-lyrics-body');
        if (el) {
          el.classList.add('active');
          if (body) {
            const targetTop = Math.max(0, el.offsetTop - body.clientHeight * 0.36);
            body.scrollTo({ top: targetTop, behavior: 'smooth' });
          }
        }
      }
    }

    async function loadTrackLyrics(track) {
      if (!track) return;
      const body = document.getElementById('fs-lyrics-body');
      const meta = document.getElementById('fs-lyrics-meta');
      if (lyricsCache[track.id]) {
        renderLyricsResult(lyricsCache[track.id], track);
        return;
      }
      meta.textContent = 'Searching...';
      body.innerHTML = `<div class="py-8 flex flex-col items-center gap-2"><div class="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin"></div><p class="text-xs text-brand-muted">Fetching synced lyrics...</p></div>`;

      const artist = cleanLyricStr((track.artist || '').split(',')[0]);
      const title = cleanLyricStr(track.title || '');
      let found = null;

      if (window.location.protocol !== 'file:') {
        try {
          const qs = new URLSearchParams({ artist, title });
          if (track.duration) qs.set('duration', String(Math.round(track.duration)));
          const r = await fetch(`/api/lyrics?${qs.toString()}`);
          if (r.ok) {
            const d = await r.json();
            if (d && (d.syncedLyrics || d.plainLyrics)) found = d;
          }
        } catch(e) {}
      }

      lyricsCache[track.id] = found || { empty: true };
      const cur = playingQueue[currentIndex];
      if (cur && cur.id === track.id) renderLyricsResult(found, track);
    }

    function toggleLyricsView() {
      haptic('light');
      if (fsPanelMode === 'lyrics') {
        setFsPanelMode('art');
      } else {
        setFsPanelMode('lyrics');
        const track = playingQueue[currentIndex];
        if (track && activeLyricsTrackId !== track.id) loadTrackLyrics(track);
      }
    }

    let lastVolIcon = '';
    function applyVolumeUI() {
      audioEl.volume = isMuted ? 0 : savedVolume;
      audioEl.muted = isMuted;
      const slider = document.getElementById('fs-volume-slider');
      if (slider) slider.value = isMuted ? 0 : Math.round(savedVolume * 100);
      const iconName = (isMuted || savedVolume === 0) ? 'volume-x' : (savedVolume < 0.5 ? 'volume-1' : 'volume-2');
      if (iconName !== lastVolIcon) {
        lastVolIcon = iconName;
        const muteBtn = document.getElementById('btn-mute');
        if (muteBtn) {
          muteBtn.innerHTML = `<i data-lucide="${iconName}" class="w-4 h-4" id="icon-volume"></i>`;
          scheduleLucideIcons();
        }
      }
    }

    function setVolume(val) {
      const v = Math.max(0, Math.min(1, Number(val) / 100));
      savedVolume = v;
      isMuted = (v === 0);
      localStorage.setItem('poabm_volume', String(savedVolume));
      localStorage.setItem('poabm_muted', String(isMuted));
      applyVolumeUI();
    }

    function toggleMute() {
      haptic('light');
      isMuted = !isMuted;
      if (!isMuted && savedVolume === 0) savedVolume = 0.8;
      localStorage.setItem('poabm_volume', String(savedVolume));
      localStorage.setItem('poabm_muted', String(isMuted));
      applyVolumeUI();
    }


    function sampleImageDominantColor(imgSrc, fallbackColor, callback) {
      if (!imgSrc || imgSrc.includes('logo.png')) return callback(fallbackColor);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 16;
          canvas.height = 16;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, 16, 16);
          const d = ctx.getImageData(0, 0, 16, 16).data;
          let rSum = 0, gSum = 0, bSum = 0, count = 0;
          let maxSat = 0, bestR = 51, bestG = 65, bestB = 85;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i], g = d[i+1], b = d[i+2], a = d[i+3];
            if (a < 128) continue;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const lum = (max + min) / 510;
            if (lum < 0.12 || lum > 0.88) continue;
            const sat = (max - min) / (max || 1);
            if (sat > maxSat) {
              maxSat = sat;
              bestR = r; bestG = g; bestB = b;
            }
            rSum += r; gSum += g; bSum += b; count++;
          }
          if (maxSat > 0.15) {
            callback(`rgb(${bestR}, ${bestG}, ${bestB})`);
          } else if (count > 0) {
            callback(`rgb(${Math.round(rSum/count)}, ${Math.round(gSum/count)}, ${Math.round(bSum/count)})`);
          } else {
            callback(fallbackColor);
          }
        } catch (e) {
          callback(fallbackColor);
        }
      };
      img.onerror = () => callback(fallbackColor);
      img.src = imgSrc;
    }

    let sleepEndAt = 0;
    let sleepCountdownInterval = null;
    function setSleepMode(mode) {
      if (sleepTimerId) { clearTimeout(sleepTimerId); sleepTimerId = null; }
      if (sleepCountdownInterval) { clearInterval(sleepCountdownInterval); sleepCountdownInterval = null; }
      sleepEndAt = 0;
      sleepMode = mode;
      const badge = document.getElementById('sleep-badge');
      const label = document.getElementById('sleep-label');
      const dLabel = document.getElementById('desk-sleep-label');
      const dBtn = document.getElementById('desk-btn-sleep-timer');
      const btn = document.getElementById('btn-sleep-timer');
      if (mode === 'off') {
        if (badge) badge.classList.add('hidden');
        if (label) label.classList.remove('hidden');
        if (dLabel) dLabel.textContent = 'Sleep';
        if (dBtn) {
          dBtn.classList.remove('bg-amber-400/20', 'text-amber-300', 'border-amber-400/40');
          dBtn.classList.add('bg-white/5', 'text-slate-300', 'border-white/10');
        }
        if (btn) {
          btn.classList.remove('bg-amber-400/20', 'text-amber-300', 'border-amber-400/40');
          btn.classList.add('bg-white/5', 'text-slate-300', 'border-white/5');
        }
      } else {
        const txt = mode === 'end' ? 'End' : `${mode}m`;
        if (badge) {
          badge.textContent = txt;
          badge.classList.remove('hidden');
        }
        if (label) label.classList.add('hidden');
        if (dLabel) dLabel.textContent = `Sleep (${txt})`;
        if (dBtn) {
          dBtn.classList.add('bg-amber-400/20', 'text-amber-300', 'border-amber-400/40');
          dBtn.classList.remove('bg-white/5', 'text-slate-300', 'border-white/10');
        }
        if (btn) {
          btn.classList.add('bg-amber-400/20', 'text-amber-300', 'border-amber-400/40');
          btn.classList.remove('bg-white/5', 'text-slate-300', 'border-white/5');
        }
        if (mode !== 'end') {
          const totalMs = Number(mode) * 60 * 1000;
          sleepEndAt = Date.now() + totalMs;
          sleepCountdownInterval = setInterval(() => {
            const remSec = Math.max(0, Math.ceil((sleepEndAt - Date.now()) / 1000));
            const mm = Math.floor(remSec / 60);
            const ss = String(remSec % 60).padStart(2, '0');
            const fmt = `${mm}:${ss}`;
            if (badge) badge.textContent = fmt;
            if (dLabel) dLabel.textContent = `Sleep (${fmt})`;
            const statusEl = document.getElementById('sleep-modal-status');
            if (statusEl) statusEl.textContent = `Pausing playback in ${fmt}`;
            if (remSec <= 0 && sleepCountdownInterval) { clearInterval(sleepCountdownInterval); sleepCountdownInterval = null; }
          }, 1000);
          sleepTimerId = setTimeout(() => {
            setSleepMode('off');
            if (usingRealAudio) audioEl.pause();
            else clearInterval(simTimer);
            isPlaying = false;
            updatePlayIcons();
            showToast('Sleep timer paused playback.');
          }, totalMs);
        }
      }
      syncSleepModalUI();
    }

    function syncSleepModalUI() {
      const statusEl = document.getElementById('sleep-modal-status');
      const offBtn = document.getElementById('btn-sleep-turn-off');
      if (statusEl) {
        statusEl.textContent = sleepMode === 'off'
          ? 'Timer is currently off'
          : (sleepMode === 'end' ? 'Pausing after current track' : `Pausing playback in ${sleepMode} minutes`);
      }
      if (offBtn) offBtn.classList.toggle('hidden', sleepMode === 'off');
      document.querySelectorAll('#sleep-preset-grid [data-sleep-opt]').forEach(btn => {
        const active = btn.getAttribute('data-sleep-opt') === sleepMode;
        btn.className = active
          ? 'py-2.5 px-2 rounded-2xl bg-amber-400/20 border border-amber-400/40 text-xs font-bold text-amber-200 transition-all active:scale-95 shadow-sm' + (btn.getAttribute('data-sleep-opt') === 'end' ? ' col-span-2' : '')
          : 'py-2.5 px-2 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-all active:scale-95' + (btn.getAttribute('data-sleep-opt') === 'end' ? ' col-span-2' : '');
      });
    }

    function openSleepTimerModal() {
      haptic('light');
      syncSleepModalUI();
      const modal = document.getElementById('sleep-timer-modal');
      if (modal) modal.classList.remove('hidden');
    }

    function closeSleepTimerModal() {
      const modal = document.getElementById('sleep-timer-modal');
      if (modal) modal.classList.add('hidden');
    }

    function selectSleepPreset(mode) {
      haptic('selection');
      setSleepMode(mode);
      closeSleepTimerModal();
      const label = mode === 'off' ? 'Sleep timer off' : (mode === 'end' ? 'Sleep timer: Stop after track' : `Sleep timer: ${mode} min`);
      showToast(label);
    }

    let currentStoryTrack = null;
    let currentStoryStyle = 'aura'; // 'aura' | 'noir' | 'poster'

    function setStoryStyle(style) {
      currentStoryStyle = style;
      ['aura', 'noir', 'poster'].forEach(s => {
        const btn = document.getElementById(`btn-story-style-${s}`);
        if (btn) {
          const isActive = (s === style);
          btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
          btn.classList.toggle('bg-white', isActive);
          btn.classList.toggle('text-black', isActive);
          btn.classList.toggle('shadow', isActive);
          btn.classList.toggle('text-slate-400', !isActive);
        }
      });
      if (currentStoryTrack) renderStoryCanvas(currentStoryTrack);
    }

    function openStoryShareModal() {
      const track = playingQueue[currentIndex];
      if (!track) return;
      haptic('light');
      currentStoryTrack = track;
      const modal = document.getElementById('story-share-modal');
      if (modal) modal.classList.remove('hidden');
      renderStoryCanvas(track);
    }

    function closeStoryShareModal() {
      haptic('light');
      const modal = document.getElementById('story-share-modal');
      if (modal) modal.classList.add('hidden');
    }

    async function renderStoryCanvas(track) {
      const canvas = document.getElementById('story-canvas');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const loading = document.getElementById('story-loading');
      if (loading) loading.classList.remove('hidden');

      const W = 1080;
      const H = 1920;
      canvas.width = W;
      canvas.height = H;

      const coverSrc = getTrackCover(track);
      const img = new Image();
      img.crossOrigin = 'anonymous';

      await new Promise(resolve => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = coverSrc;
      });

      const year = track.release_year || track.year || '';
      const mood = (track.playlists && track.playlists[0]) || 'Master Vault';

      if (currentStoryStyle === 'noir') {
        renderStoryNoir(ctx, track, img, W, H, year, mood);
      } else if (currentStoryStyle === 'poster') {
        renderStoryPoster(ctx, track, img, W, H, year, mood);
      } else {
        renderStoryAura(ctx, track, img, W, H, year, mood);
      }

      if (loading) loading.classList.add('hidden');
    }

    // STYLE 1: AURA GLASS (Ambient Glow + Sliding Vinyl Sleeve + Audio Timeline + NO URL)
    function renderStoryAura(ctx, track, img, W, H, year, mood) {
      // 1. Full-bleed blurred cover background
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, W, H);

      try {
        ctx.save();
        if (typeof ctx.filter !== 'undefined') {
          ctx.filter = 'blur(75px) brightness(0.38) saturate(1.4)';
        }
        if (img.complete && img.naturalWidth) {
          ctx.drawImage(img, -100, -100, W + 200, H + 200);
        }
        ctx.restore();
      } catch(e) {}

      // Dark atmospheric vignette
      const radVignette = ctx.createRadialGradient(W / 2, H / 2, 250, W / 2, H / 2, 950);
      radVignette.addColorStop(0, 'rgba(5, 6, 8, 0.25)');
      radVignette.addColorStop(0.7, 'rgba(5, 6, 8, 0.85)');
      radVignette.addColorStop(1, '#050608');
      ctx.fillStyle = radVignette;
      ctx.fillRect(0, 0, W, H);

      // Top Luxury Imprint
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('◈   T H E   S O N G   D R O P', W / 2, 185);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.60)';
      ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('THE MASTER VAULT', W / 2, 224);
      ctx.restore();

      // Sliding Vinyl Record behind sleeve
      const sleeveSize = 620;
      const sleeveX = (W - sleeveSize) / 2 - 25;
      const sleeveY = 400;

      const vinylRadius = 280;
      const vinylCenterX = sleeveX + sleeveSize + 60;
      const vinylCenterY = sleeveY + sleeveSize / 2;

      ctx.save();
      ctx.beginPath();
      ctx.arc(vinylCenterX, vinylCenterY, vinylRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#0c0d12';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Concentric Vinyl Grooves
      for (let r = 80; r < vinylRadius - 15; r += 28) {
        ctx.beginPath();
        ctx.arc(vinylCenterX, vinylCenterY, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Vinyl Center Label
      ctx.save();
      ctx.beginPath();
      ctx.arc(vinylCenterX, vinylCenterY, 95, 0, Math.PI * 2);
      ctx.clip();
      if (img.complete && img.naturalWidth) {
        ctx.drawImage(img, vinylCenterX - 95, vinylCenterY - 95, 190, 190);
      } else {
        ctx.fillStyle = '#1e293b';
        ctx.fill();
      }
      ctx.restore();

      // Spindle hole
      ctx.beginPath();
      ctx.arc(vinylCenterX, vinylCenterY, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#050608';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // Main Floating Album Sleeve
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
      ctx.shadowBlur = 70;
      ctx.shadowOffsetY = 30;
      ctx.fillStyle = '#10131c';
      roundRectPath(ctx, sleeveX, sleeveY, sleeveSize, sleeveSize, 32);
      ctx.fill();
      ctx.restore();

      ctx.save();
      roundRectPath(ctx, sleeveX, sleeveY, sleeveSize, sleeveSize, 32);
      ctx.clip();
      if (img.complete && img.naturalWidth) {
        ctx.drawImage(img, sleeveX, sleeveY, sleeveSize, sleeveSize);
      }
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 2.5;
      roundRectPath(ctx, sleeveX, sleeveY, sleeveSize, sleeveSize, 32);
      ctx.stroke();
      ctx.restore();

      // Track Typography
      ctx.save();
      ctx.textAlign = 'center';

      // Song Title
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 54px "Plus Jakarta Sans", sans-serif';
      let title = track.title || 'Untitled';
      if (ctx.measureText(title).width > 860) {
        while (title.length > 3 && ctx.measureText(title + '...').width > 860) {
          title = title.slice(0, -1);
        }
        title += '...';
      }
      ctx.fillText(title, W / 2, 1180);

      // Artist Name
      ctx.fillStyle = '#38bdf8';
      ctx.font = '600 36px "Plus Jakarta Sans", sans-serif';
      let artist = track.artist || 'Unknown Artist';
      if (ctx.measureText(artist).width > 860) {
        artist = artist.slice(0, 42) + '...';
      }
      ctx.fillText(artist, W / 2, 1245);

      // Mood & Era Pill
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.font = '500 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${mood}${year ? '  •  ' + year : ''}`, W / 2, 1300);

      // Aesthetic Scrubber Bar
      const scrubX = 200;
      const scrubW = 680;
      const scrubY = 1430;

      // Inactive track
      ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
      roundRectPath(ctx, scrubX, scrubY, scrubW, 6, 3);
      ctx.fill();

      // Active track
      const activeW = 310;
      const scrubGrad = ctx.createLinearGradient(scrubX, scrubY, scrubX + activeW, scrubY);
      scrubGrad.addColorStop(0, '#38bdf8');
      scrubGrad.addColorStop(1, '#a855f7');
      ctx.fillStyle = scrubGrad;
      roundRectPath(ctx, scrubX, scrubY, activeW, 6, 3);
      ctx.fill();

      // Scrub Thumb dot
      ctx.beginPath();
      ctx.arc(scrubX + activeW, scrubY + 3, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Timestamps
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.font = '500 20px "Plus Jakarta Sans", monospace';
      ctx.textAlign = 'left';
      ctx.fillText('01:34', scrubX, scrubY + 44);
      ctx.textAlign = 'right';
      ctx.fillText(track.duration_formatted || '03:45', scrubX + scrubW, scrubY + 44);

      // Bottom Minimalist Signature (NO URL!)
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('◈   N O C T U R N A L   S O U N D S C A P E S', W / 2, 1750);
      ctx.restore();
    }

    // STYLE 2: VINYL NOIR (Pure Pitch Black + Large Turntable Vinyl + Swiss Minimalist Type)
    function renderStoryNoir(ctx, track, img, W, H, year, mood) {
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, W, H);

      // Subtle ambient gold radial halo
      const goldHalo = ctx.createRadialGradient(W / 2, 700, 50, W / 2, 700, 500);
      goldHalo.addColorStop(0, 'rgba(245, 158, 11, 0.12)');
      goldHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = goldHalo;
      ctx.fillRect(0, 0, W, H);

      // Top Monogram
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#d97706';
      ctx.font = 'bold 22px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('◈   S O N G D R O P   N O I R', W / 2, 180);
      ctx.restore();

      // Huge Turntable Vinyl Disc
      const vRadius = 360;
      const vX = W / 2;
      const vY = 680;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.95)';
      ctx.shadowBlur = 60;
      ctx.beginPath();
      ctx.arc(vX, vY, vRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0c10';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Fine concentric sound grooves
      for (let r = 160; r < vRadius - 10; r += 22) {
        ctx.beginPath();
        ctx.arc(vX, vY, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Large Center Artwork
      ctx.save();
      ctx.beginPath();
      ctx.arc(vX, vY, 150, 0, Math.PI * 2);
      ctx.clip();
      if (img.complete && img.naturalWidth) {
        ctx.drawImage(img, vX - 150, vY - 150, 300, 300);
      } else {
        ctx.fillStyle = '#1e293b';
        ctx.fill();
      }
      ctx.restore();

      // Spindle center ring
      ctx.beginPath();
      ctx.arc(vX, vY, 24, 0, Math.PI * 2);
      ctx.fillStyle = '#050608';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();

      // Bold Typography
      ctx.save();
      ctx.textAlign = 'center';

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 56px "Plus Jakarta Sans", sans-serif';
      let title = track.title || 'Untitled';
      if (ctx.measureText(title).width > 880) {
        title = title.slice(0, 32) + '...';
      }
      ctx.fillText(title, W / 2, 1220);

      ctx.fillStyle = '#f59e0b';
      ctx.font = '600 38px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(track.artist || 'Unknown Artist', W / 2, 1290);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.font = '500 22px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`CURATED SELECTION  •  ${year || 'VAULT'}`, W / 2, 1350);

      // Dynamic Audio Equalizer Bars
      const bars = 24;
      const bW = 10;
      const bGap = 16;
      const totalBW = bars * (bW + bGap) - bGap;
      const startBX = (W - totalBW) / 2;
      const bCenterY = 1520;
      const rawIdStr = String(track.message_id || track.id || '1');
      let numId = parseInt(rawIdStr, 10);
      if (!Number.isFinite(numId)) {
        numId = Array.from(rawIdStr).reduce((acc, ch) => ((acc * 31) + ch.charCodeAt(0)) & 0x7fffffff, 7);
      }

      for (let i = 0; i < bars; i++) {
        const factor = Math.sin((i / bars) * Math.PI);
        const bH = Math.max(14, Math.round(90 * factor * (0.3 + 0.7 * (((numId * (i + 5)) % 40) / 40))));
        const bx = startBX + i * (bW + bGap);
        const by = bCenterY - bH / 2;
        ctx.fillStyle = '#f59e0b';
        roundRectPath(ctx, bx, by, bW, bH, bW / 2);
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('◈   V I N Y L   A R C H I V E', W / 2, 1750);
      ctx.restore();
    }

    // STYLE 3: EDITORIAL POSTER (Full Bleed Cover Fade + Magazine Typography)
    function renderStoryPoster(ctx, track, img, W, H, year, mood) {
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, W, H);

      // Top 58% Artwork with Fade
      const artH = 1100;
      if (img.complete && img.naturalWidth) {
        ctx.save();
        ctx.drawImage(img, 0, 0, W, artH);
        ctx.restore();
      }

      // Smooth dark gradient overlay from artwork to solid black
      const fadeGrad = ctx.createLinearGradient(0, artH - 450, 0, artH);
      fadeGrad.addColorStop(0, 'rgba(5, 6, 8, 0)');
      fadeGrad.addColorStop(0.5, 'rgba(5, 6, 8, 0.75)');
      fadeGrad.addColorStop(1, '#050608');
      ctx.fillStyle = fadeGrad;
      ctx.fillRect(0, artH - 450, W, 450);

      // Editorial Typography
      ctx.save();
      ctx.textAlign = 'left';
      const margin = 100;

      // Track Number / Tag
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 22px "Plus Jakarta Sans", monospace';
      ctx.fillText('01 // THE MASTER VAULT', margin, 1230);

      // Title
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 64px "Plus Jakarta Sans", sans-serif';
      let title = track.title || 'Untitled';
      if (ctx.measureText(title).width > (W - margin * 2)) {
        title = title.slice(0, 26) + '...';
      }
      ctx.fillText(title, margin, 1315);

      // Artist
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 40px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(track.artist || 'Unknown Artist', margin, 1380);

      // Meta Tag
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.font = '500 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${mood}  •  ${year || 'Timeless'}`, margin, 1435);

      // Divider line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(margin, 1500);
      ctx.lineTo(W - margin, 1500);
      ctx.stroke();

      // Bottom Bar
      ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.font = 'bold 22px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('THE SONG DROP', margin, 1720);
      ctx.textAlign = 'right';
      ctx.fillText('CURATED SOUNDSCAPES', W - margin, 1720);
      ctx.restore();
    }

    function roundRectPath(ctx, x, y, width, height, radius) {
      if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, radius);
        return;
      }
      ctx.beginPath();
      ctx.moveTo(x + radius, y);
      ctx.lineTo(x + width - radius, y);
      ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
      ctx.lineTo(x + width, y + height - radius);
      ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
      ctx.lineTo(x + radius, y + height);
      ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
      ctx.lineTo(x, y + radius);
      ctx.quadraticCurveTo(x, y, x + radius, y);
      ctx.closePath();
    }

    function downloadStoryCard() {
      const canvas = document.getElementById('story-canvas');
      if (!canvas || !currentStoryTrack) return;
      haptic('medium');
      const cleanArtist = (currentStoryTrack.artist || 'Artist').replace(/[^a-zA-Z0-9_\- .()]/g, '_').trim();
      const cleanTitle = (currentStoryTrack.title || 'Track').replace(/[^a-zA-Z0-9_\- .()]/g, '_').trim();
      const fn = `TheSongDrop_${cleanArtist}_${cleanTitle}_Story.png`;

      try {
        canvas.toBlob(blob => {
          if (!blob) {
            showToast('Could not export story card image');
            return;
          }
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fn;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          showToast('Story Card saved to device!');
        }, 'image/png');
      } catch (e) {
        showToast('Image export restricted by browser');
      }
    }

    async function shareStoryCard() {
      const canvas = document.getElementById('story-canvas');
      if (!canvas || !currentStoryTrack) return;
      haptic('medium');
      const cleanArtist = (currentStoryTrack.artist || 'Artist').replace(/[^a-zA-Z0-9_\- .()]/g, '_').trim();
      const cleanTitle = (currentStoryTrack.title || 'Track').replace(/[^a-zA-Z0-9_\- .()]/g, '_').trim();
      const fn = `TheSongDrop_${cleanArtist}_${cleanTitle}_Story.png`;

      try {
        canvas.toBlob(async blob => {
          if (!blob) {
            downloadStoryCard();
            return;
          }
          const file = new File([blob], fn, { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({
                title: `${currentStoryTrack.title} — ${currentStoryTrack.artist}`,
                text: `Listening to ${currentStoryTrack.artist} — ${currentStoryTrack.title} on The Song Drop`,
                files: [file]
              });
              return;
            } catch (err) {
              if (err.name === 'AbortError') return;
            }
          }
          downloadStoryCard();
        }, 'image/png');
      } catch (e) {
        downloadStoryCard();
      }
    }

    function toggleFavorite(e, trackId) {
      e.stopPropagation();
      haptic('medium');
      const idx = favorites.indexOf(trackId);
      if (idx > -1) favorites.splice(idx, 1);
      else favorites.push(trackId);
      localStorage.setItem('poabm_favorites', JSON.stringify(favorites));
      updateHeartIcons(trackId);
      refreshCurrentView();
    }
    function toggleFavoriteCurrent(e) {
      e.stopPropagation();
      if (playingQueue.length === 0) return;
      toggleFavorite(e, playingQueue[currentIndex].id);
    }
    function updateHeartIcons(trackId) {
      const isFav = favorites.includes(trackId);
      [document.getElementById('mini-heart-icon'), document.getElementById('fs-heart-icon')].forEach(h => {
        h.classList.toggle('text-rose-400', isFav);
        h.classList.toggle('fill-current', isFav);
        h.classList.toggle('text-slate-400', !isFav);
      });
    }
    function openFullScreenPlayer(e) {
      if (e && (e.target.closest('a') || e.target.closest('button'))) return;
      if (window.innerWidth >= 1024) setFsPanelMode(desktopStudioTab || 'resonance');
      else setFsPanelMode('art');
      document.getElementById('fullscreen-player').classList.remove('translate-y-full');
      if (isPlaying) startHaloLoop();
      document.body.style.overflow = 'hidden';
      const root = document.getElementById('app-root');
      if (root) root.classList.add('scale-[0.96]', 'opacity-60', 'blur-[1px]');
      updateDownloadStateForCurrentTrack();
    }
    function closeFullScreenPlayer() {
      document.getElementById('fullscreen-player').classList.add('translate-y-full');
      document.body.style.overflow = '';
      if (fsPanelMode !== 'art') setFsPanelMode('art');
      const root = document.getElementById('app-root');
      if (root) root.classList.remove('scale-[0.96]', 'opacity-60', 'blur-[1px]');
    }
    function updateAmbientGlow(color) {
      const glowColor = color || '#334155';
      const bgGlow = document.getElementById('ambient-glow');
      if (bgGlow) bgGlow.style.backgroundColor = glowColor;
      const fsGlow = document.getElementById('fs-art-glow');
      if (fsGlow) fsGlow.style.backgroundColor = glowColor;
    }


    // ================= LAZY ADMIN CONSOLE LOADER (~85 KB excluded from consumer bundle) =================
    let _adminModuleLoading = null;
    async function openAdminModal() {
      if (typeof window._openAdminModalImpl === 'function') {
        return window._openAdminModalImpl();
      }
      if (!_adminModuleLoading) {
        _adminModuleLoading = (async () => {
          const root = document.getElementById('admin-lazy-root');
          if (root && !root.dataset.loaded) {
            const res = await fetch('/assets/admin-modals.html?v=1');
            if (!res.ok) throw new Error('Failed to load admin UI');
            root.innerHTML = await res.text();
            root.dataset.loaded = '1';
            if (typeof scheduleLucideIcons === 'function') scheduleLucideIcons();
          }
          await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = '/assets/admin.js?v=1';
            s.onload = resolve;
            s.onerror = () => reject(new Error('Failed to load admin script'));
            document.head.appendChild(s);
          });
        })();
      }
      try {
        await _adminModuleLoading;
        if (typeof window._openAdminModalImpl === 'function') {
          return window._openAdminModalImpl();
        }
      } catch (err) {
        _adminModuleLoading = null;
        if (typeof showToast === 'function') showToast('Could not load Admin Console');
      }
    }

    if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        navigator.serviceWorker.getRegistrations().then(regs => {
          for (let reg of regs) { reg.unregister(); }
        });
        if ('caches' in window) {
          caches.keys().then(names => { names.forEach(name => caches.delete(name)); });
        }
      } else {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
    }

    let fsTouchStartY = 0;
    let fsTouchCurrentY = 0;
    let fsIsDraggingDown = false;

    function initFsSwipeToDismiss() {
      const fp = document.getElementById('fullscreen-player');
      if (!fp) return;

      fp.addEventListener('touchstart', (e) => {
        if (fp.classList.contains('translate-y-full')) return;
        const target = e.target;
        if (target.closest('button, input, [role="slider"], #fs-progress-wrap, #fs-volume-wrap, #fs-lyrics-body, #fs-queue-list, #fs-resonance-list')) return;
        if (fp.scrollTop > 5) return;

        fsTouchStartY = e.touches[0].clientY;
        fsTouchCurrentY = fsTouchStartY;
        fsIsDraggingDown = true;
        fp.style.transition = 'none';
      }, { passive: true });

      fp.addEventListener('touchmove', (e) => {
        if (!fsIsDraggingDown) return;
        const clientY = e.touches[0].clientY;
        const diff = clientY - fsTouchStartY;
        if (diff > 0) {
          fsTouchCurrentY = clientY;
          const translateY = Math.max(0, diff);
          const opacity = Math.max(0.65, 1 - (translateY / 650) * 0.35);
          fp.style.transform = `translateY(${translateY}px)`;
          fp.style.opacity = opacity;
        }
      }, { passive: true });

      fp.addEventListener('touchend', () => {
        if (!fsIsDraggingDown) return;
        fsIsDraggingDown = false;
        const diff = fsTouchCurrentY - fsTouchStartY;
        fp.style.transition = 'transform 0.35s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.35s ease';
        if (diff > 110) {
          haptic('light');
          closeFullScreenPlayer();
          setTimeout(() => {
            fp.style.transform = '';
            fp.style.opacity = '';
            fp.style.transition = '';
          }, 350);
        } else {
          fp.style.transform = 'translateY(0)';
          fp.style.opacity = '1';
          setTimeout(() => {
            fp.style.transform = '';
            fp.style.opacity = '';
            fp.style.transition = '';
          }, 350);
        }
      }, { passive: true });
    }

    // ================= KEYBOARD SHORTCUTS & ESC DISMISS =================
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const order = [
          ['inapp-dialog-modal', closeInAppDialog],
          ['cover-lightbox-modal', closeCoverLightbox],
          ['user-profile-sheet', closeUserProfileSheet],
          ['track-playlists-sheet', () => { const s = document.getElementById('track-playlists-sheet'); if (s) s.classList.add('hidden'); }],
          ['adm-bulk-pl-modal', closeBulkPlaylistModal],
          ['adm-bulk-sf-modal', closeBulkSubFilterModal],
          ['admin-track-editor-modal', closeTrackEditor],
          ['admin-login-modal', closeAdminLoginModal],
          ['admin-panel-modal', closeAdminDashboard],
          ['story-share-modal', closeStoryShareModal],
          ['sleep-timer-modal', closeSleepTimerModal]
        ];
        for (const [id, fn] of order) {
          const el = document.getElementById(id);
          if (el && !el.classList.contains('hidden') && !el.classList.contains('pointer-events-none')) {
            fn();
            return;
          }
        }
        const cm = document.getElementById('cinema-modal');
        if (cm && !cm.classList.contains('is-hidden') && !cm.classList.contains('is-minimized')) {
          closeCinemaModal();
          return;
        }
        const fp = document.getElementById('fullscreen-player');
        if (fp && !fp.classList.contains('translate-y-full')) {
          closeFullScreenPlayer();
        }
        return;
      }

      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;

      const cinemaOpen = (() => {
        const cm = document.getElementById('cinema-modal');
        return Boolean(cm && !cm.classList.contains('is-hidden') && !cm.classList.contains('is-minimized'));
      })();

      if (e.code === 'Space') {
        e.preventDefault();
        if (cinemaOpen) toggleCinemaPlay();
        else togglePlay();
      } else if (e.key === 'ArrowRight') {
        if (cinemaOpen && cinemaPlayer && typeof cinemaPlayer.getCurrentTime === 'function') {
          cinemaPlayer.seekTo(cinemaPlayer.getCurrentTime() + 10, true);
        } else if (usingRealAudio && audioEl.duration) {
          audioEl.currentTime = Math.min(audioEl.duration, audioEl.currentTime + 10);
        }
      } else if (e.key === 'ArrowLeft') {
        if (cinemaOpen && cinemaPlayer && typeof cinemaPlayer.getCurrentTime === 'function') {
          cinemaPlayer.seekTo(Math.max(0, cinemaPlayer.getCurrentTime() - 10), true);
        } else if (usingRealAudio && audioEl.duration) {
          audioEl.currentTime = Math.max(0, audioEl.currentTime - 10);
        }
      } else if (e.key.toLowerCase() === 'm') {
        if (cinemaOpen) toggleCinemaMute();
        else toggleMute();
      }
    });

    window.addEventListener('resize', () => {
      const fp = document.getElementById('fullscreen-player');
      if (fp && !fp.classList.contains('translate-y-full')) {
        setFsPanelMode(fsPanelMode);
      }
    });

    function initFsArtworkSwipe() {
      const sleeve = document.getElementById('fs-sleeve-box');
      if (!sleeve) return;
      let startX = 0, startY = 0, swiping = false;
      sleeve.addEventListener('touchstart', (e) => {
        if (!e.touches || !e.touches[0]) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        swiping = true;
      }, { passive: true });
      sleeve.addEventListener('touchend', (e) => {
        if (!swiping || !e.changedTouches || !e.changedTouches[0]) return;
        swiping = false;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) nextTrack();
          else prevTrack();
        }
      }, { passive: true });
    }

    renderHeaderProfileAvatar();
    renderRecentSearchesBar();
    syncOfflineSanctuaryUI();
    initFsArtworkSwipe();
    initFsSwipeToDismiss();
    initApp();
