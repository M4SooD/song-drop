    const tg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
    if (tg) {
      tg.ready();
      tg.expand();
      tg.BackButton.onClick(() => navigateBack());
    }

        function updateMiniTitleMarquee(titleText) {
      const tEl = document.getElementById('mini-title');
      if (!tEl) return;
      tEl.textContent = titleText;
      tEl.classList.remove('marquee-active');
      tEl.classList.add('truncate');
      tEl.style.removeProperty('--marquee-dist');

      const pEl = tEl.parentElement;
      if (!pEl) return;
      setTimeout(() => {
        if (tEl.scrollWidth > pEl.clientWidth + 4) {
          const dist = -(tEl.scrollWidth - pEl.clientWidth + 16);
          tEl.style.setProperty('--marquee-dist', `${dist}px`);
          tEl.classList.remove('truncate');
          tEl.classList.add('marquee-active');
        }
      }, 150);
    }

    function updateFsTitleMarquee(titleText) {
      const tEl = document.getElementById('fs-title');
      const cEl = document.getElementById('fs-title-container');
      if (!tEl) return;
      tEl.textContent = titleText;
      tEl.classList.remove('marquee-active');
      tEl.classList.add('truncate');
      tEl.style.removeProperty('--marquee-dist');

      if (!cEl) return;
      setTimeout(() => {
        if (tEl.scrollWidth > cEl.clientWidth + 4) {
          const dist = -(tEl.scrollWidth - cEl.clientWidth + 16);
          tEl.style.setProperty('--marquee-dist', `${dist}px`);
          tEl.classList.remove('truncate');
          tEl.classList.add('marquee-active');
        }
      }, 120);
    }

    function playAllFavorites(shuffle = false) {
      const favTracks = allTracks.filter(t => favorites.includes(t.id));
      if (!favTracks.length) return;
      haptic('medium');
      originalQueue = [...favTracks];
      playingQueue = shuffle ? shuffleArray([...favTracks]) : [...favTracks];
      currentIndex = 0;
      loadTrack(playingQueue[0]);
      audioEl.play().catch(() => {});
    }

    function setSearchQuery(val) {
      const input = document.getElementById('explore-search-input');
      if (!input) return;
      let decoded = val;
      try { decoded = decodeURIComponent(val); } catch (e) {}
      input.value = decoded;
      input.dispatchEvent(new Event('input'));
    }

    function resetRailScroll(el, smooth = true) {
      if (!el || el.scrollLeft <= 2) return;
      try {
        el.scrollTo({ left: 0, behavior: smooth ? 'smooth' : 'auto' });
      } catch (e) {
        el.scrollLeft = 0;
      }
    }

    function enableHorizontalDragScroll(el) {
      if (!el) return;
      let isDown = false;
      let startX = 0;
      let scrollLeft = 0;
      let hasDragged = false;

      el.addEventListener('mousedown', (e) => {
        isDown = true;
        hasDragged = false;
        startX = e.pageX - el.offsetLeft;
        scrollLeft = el.scrollLeft;
        el.style.cursor = 'grabbing';
      });

      window.addEventListener('mouseup', () => {
        if (!isDown) return;
        isDown = false;
        el.style.cursor = '';
        setTimeout(() => { hasDragged = false; }, 60);
      });

      el.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        const x = e.pageX - el.offsetLeft;
        const walk = (x - startX) * 1.4;
        if (Math.abs(walk) > 4) hasDragged = true;
        el.scrollLeft = scrollLeft - walk;
      });

      el.addEventListener('click', (e) => {
        if (hasDragged) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
    }

    let hasMiniSwiped = false;
    function initMiniPlayerSwipe() {
      const mp = document.getElementById('mini-player-bar');
      if (!mp) return;
      let startX = 0, startY = 0, startTime = 0;
      let isTracking = false;

      mp.addEventListener('touchstart', (e) => {
        const touch = e.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        startTime = Date.now();
        hasMiniSwiped = false;
        isTracking = true;
      }, { passive: true });

      mp.addEventListener('touchend', (e) => {
        if (!isTracking) return;
        isTracking = false;
        const touch = e.changedTouches[0];
        const diffX = touch.clientX - startX;
        const diffY = touch.clientY - startY;
        const duration = Date.now() - startTime;

        // Swipe up to open Fullscreen Player (horizontal swipe disabled so scrubbing never conflicts)
        if (diffY < -30 && Math.abs(diffX) < 40 && duration < 500) {
          hasMiniSwiped = true;
          haptic('light');
          openFullScreenPlayer();
          setTimeout(() => { hasMiniSwiped = false; }, 350);
          return;
        }

        setTimeout(() => { hasMiniSwiped = false; }, 120);
      }, { passive: true });

      mp.addEventListener('click', (e) => {
        if (hasMiniSwiped) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        openFullScreenPlayer(e);
      });
    }

    function haptic(type = 'light') {
      if (tg && tg.HapticFeedback) {
        try {
          if (type === 'selection' && typeof tg.HapticFeedback.selectionChanged === 'function') {
            tg.HapticFeedback.selectionChanged();
            return;
          }
          if ((type === 'success' || type === 'warning' || type === 'error') && typeof tg.HapticFeedback.notificationOccurred === 'function') {
            tg.HapticFeedback.notificationOccurred(type);
            return;
          }
          tg.HapticFeedback.impactOccurred(type);
          return;
        } catch(e) {}
      }
      if (navigator && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(type === 'medium' ? 14 : 7); } catch(e) {}
      }
    }

    const audioEl = document.getElementById('audio-engine');
    let catalog = null;
    let plConfig = {};
    let allArtists = [];
    let allTracks = [];
    let viewTracks = [];
    let originalQueue = [];
    let playingQueue = [];
    let currentIndex = 0;

    let isPlaying = false;
    let isShuffle = localStorage.getItem('poabm_shuffle') === 'true';
    let repeatMode = localStorage.getItem('poabm_repeat') || 'off'; // 'off' | 'all' | 'one'
    let fsPanelMode = 'art'; // 'art' | 'info' | 'queue'
    let savedVolume = parseFloat(localStorage.getItem('poabm_volume') ?? '1');
    if (isNaN(savedVolume) || savedVolume < 0 || savedVolume > 1) savedVolume = 1;
    let isMuted = localStorage.getItem('poabm_muted') === 'true';
    let sleepTimerId = null;
    let sleepMode = 'off'; // 'off' | '15' | '30' | '60' | 'end'
    let navHistory = [{ view: 'home', param: null }];
    let currentView = 'home';
    let currentPlaylistTarget = null;
    let currentArtistTarget = null;
    let currentGenreTarget = null;
    let currentListTarget = null;
    let currentLibTab = 'playlists';

    let favorites = JSON.parse(localStorage.getItem('poabm_favorites') || '[]');
    let simTimer = null;
    let currentSeconds = 0;
    let usingRealAudio = false;
    let listLimit = 100;
    let currentLoadToken = 0;
    let _lucideRaf = 0;
    function scheduleLucideIcons() {
      if (_lucideRaf) return;
      _lucideRaf = requestAnimationFrame(() => {
        _lucideRaf = 0;
        if (typeof lucide !== 'undefined') lucide.createIcons();
      });
    }

    function openCatalogIDB() {
      return new Promise((resolve, reject) => {
        if (!window.indexedDB || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
          return resolve(null);
        }
        const req = indexedDB.open('songdrop_cache_db', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
    }

    function hydrateCompactCatalog(raw) {
      if (!raw || raw.v !== 3 || !Array.isArray(raw.t_rows)) return raw;
      const DZ1 = 'https://cdn-images.dzcdn.net/images/cover/';
      const DZ2 = 'https://e-cdns-images.dzcdn.net/images/cover/';
      const unpackUrl = (u) => !u ? '' : (u.startsWith('dz:') ? DZ1 + u.slice(3) : (u.startsWith('ez:') ? DZ2 + u.slice(3) : u));
      const pNames = raw.pl_names || [];
      const gNames = raw.g_names || [];
      const fmtDur = (s) => {
        const n = Math.max(0, Number(s) || 0);
        return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
      };
      const hydrated = {
        ...raw,
        tracks: raw.t_rows.map(r => {
          const mid = r[1];
          const dur = r[6] || 0;
          let ps = undefined;
          if (r[10] && typeof r[10] === 'object') {
            ps = {};
            for (const k in r[10]) {
              const pName = pNames[Number(k)];
              if (pName) ps[pName] = r[10][k];
            }
          }
          return {
            id: r[0] || `track_${mid}`,
            message_id: mid,
            title: r[2] || '',
            artist: r[3] || '',
            album: r[4] || '',
            year: r[5] || '',
            duration: dur,
            duration_formatted: fmtDur(dur),
            cover_url: unpackUrl(r[7]),
            playlists: (r[8] || []).map(i => pNames[i]).filter(Boolean),
            genres: (r[9] || []).map(i => gNames[i]).filter(Boolean),
            playlist_subfilters: ps,
            sub_filter: r[11] || '',
            hidden: Boolean(r[12])
          };
        }),
        all_artists: (raw.a_rows || []).map(a => ({ name: a[0], count: a[1], img: unpackUrl(a[2]) }))
      };
      return hydrated;
    }

    async function idbGetCatalog() {
      try {
        const db = await openCatalogIDB();
        if (!db) return null;
        return await new Promise((resolve) => {
          const tx = db.transaction('kv', 'readonly');
          const r = tx.objectStore('kv').get('catalog_v14');
          r.onsuccess = () => resolve(r.result || null);
          r.onerror = () => resolve(null);
        });
      } catch(e) { return null; }
    }

    async function idbSetCatalog(data) {
      try {
        const db = await openCatalogIDB();
        if (!db || !data) return;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(data, 'catalog_v14');
      } catch(e) {}
    }

    let catalogFullReady = false;
    let catalogFullPromise = null;
    let _cachedFreshSortedPool = null;
    let _latestNewTracksPayload = null;

    async function ensureFullCatalogReady() {
      if (catalogFullReady || !catalogFullPromise) return true;
      try { await catalogFullPromise; } catch (e) {}
      return catalogFullReady;
    }

    async function initApp() {
      try {
        initOfflineIndex().catch(() => {});
        const catPromise = fetch('/data/catalog.json?v=14');
        const newPromise = fetch(`/api/new-tracks?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
        const cachedCat = await idbGetCatalog();

        if (cachedCat && !cachedCat.is_boot && (Array.isArray(cachedCat.t_rows) || Array.isArray(cachedCat.tracks))) {
          catalog = hydrateCompactCatalog(cachedCat);
          catalogFullReady = true;
          catPromise.then(async (res) => {
            if (!res || !res.ok) return;
            const fresh = await res.json();
            if (fresh && (Array.isArray(fresh.t_rows) || Array.isArray(fresh.tracks))) {
              idbSetCatalog(fresh);
            }
          }).catch(() => {});
        } else {
          // Progressive Cold Boot: paint Home in <300ms from ~25 KB boot.json while full catalog streams in background
          let bootedFast = false;
          try {
            const bootRes = await fetch('/data/boot.json?v=1');
            if (bootRes && bootRes.ok) {
              const bootRaw = await bootRes.json();
              if (bootRaw && Array.isArray(bootRaw.t_rows) && bootRaw.t_rows.length > 0) {
                catalog = hydrateCompactCatalog(bootRaw);
                bootedFast = true;
              }
            }
          } catch (e) {}

          if (bootedFast) {
            catalogFullReady = false;
            catalogFullPromise = catPromise.then(async (catRes) => {
              if (!catRes || !catRes.ok) return;
              const rawCat = await catRes.json();
              if (!rawCat || (!Array.isArray(rawCat.t_rows) && !Array.isArray(rawCat.tracks))) return;
              catalog = hydrateCompactCatalog(rawCat);
              plConfig = catalog.playlist_config || {};
              allArtists = catalog.all_artists || [];
              allTracks = catalog.tracks || [];
              _cachedFreshSortedPool = null;
              catalogFullReady = true;
              if (_latestNewTracksPayload && typeof window._applyNewTracksData === 'function') {
                window._applyNewTracksData(_latestNewTracksPayload);
              }
              updateLiveCatalogCounts();
              setTimeout(() => idbSetCatalog(rawCat), 600);
              if (currentView === 'home') {
                renderStageFreshDrops(false);
                renderDailyPressing();
              } else if (currentView === 'vault') {
                renderVaultBrowser(currentVaultSubtab);
              } else if (currentView === 'search' || currentView === 'explore') {
                renderExploreGenres();
              }
            }).catch(() => { catalogFullReady = true; });
          } else {
            const catRes = await catPromise;
            const rawCat = await catRes.json();
            catalog = hydrateCompactCatalog(rawCat);
            catalogFullReady = true;
            setTimeout(() => idbSetCatalog(rawCat), 800);
          }
        }
        plConfig = catalog.playlist_config || {};
        allArtists = catalog.all_artists || [];
        allTracks = catalog.tracks || [];

        const applyNewTracksData = (newData) => {
          if (!newData) return;
          if (newData.hidden_playlists && Array.isArray(newData.hidden_playlists)) {
            HIDDEN_PLAYLISTS = new Set(newData.hidden_playlists);
          }
          if (newData.custom_playlists && typeof newData.custom_playlists === 'object') {
            for (const [cName, cCfg] of Object.entries(newData.custom_playlists)) {
              if (cCfg && cCfg.name) {
                if (!catalog.playlists[cCfg.name]) catalog.playlists[cCfg.name] = 0;
                plConfig[cCfg.name] = {
                  cover: cCfg.cover || '/assets/logo.png',
                  desc: cCfg.desc || `Curated collection • ${cCfg.name}`,
                  color: cCfg.color || '#1e293b'
                };
              }
            }
          }
          if (newData.overrides && typeof newData.overrides === 'object') {
            const trMap = new Map(allTracks.map(t => [String(t.id), t]));
            for (const [tId, ov] of Object.entries(newData.overrides)) {
              const tr = trMap.get(String(tId));
              if (tr && ov) {
                if (Array.isArray(ov.playlists)) tr.playlists = ov.playlists;
                if (Array.isArray(ov.genres)) tr.genres = ov.genres;
                if (typeof ov.hidden === 'boolean') tr.hidden = ov.hidden;
                if (ov.sub_filter !== undefined) tr.sub_filter = ov.sub_filter;
                if (ov.artist) tr.artist = ov.artist;
                if (ov.title) tr.title = ov.title;
                if (ov.album) tr.album = ov.album;
                if (ov.year) tr.year = String(ov.year);
                if (ov.cover_url) tr.cover_url = ov.cover_url;
              }
            }
          }
          if (newData.tracks && newData.tracks.length > 0) {
            const normPart = s => (s || '').toLowerCase().replace(/[\(\[\{].*?[\)\]\}]/g, '').replace(/[^a-z0-9؀-ۿ]/g, '');
            const normTrack = t => `${normPart(t.artist)}:::${normPart(t.title)}`;
            const existingIds = new Set(allTracks.map(t => t.id));
            const normToTrack = new Map();
            for (const t of allTracks) {
              const nk = normTrack(t);
              if (nk !== ':::') normToTrack.set(nk, t);
            }
            const uniqueNew = [];
            const artistMap = new Map(allArtists.map(a => [a.name.toLowerCase(), a]));
            const addPlaylistToConfig = (pl, cover) => {
              catalog.playlists[pl] = (catalog.playlists[pl] || 0) + 1;
              if (!plConfig[pl]) {
                plConfig[pl] = { cover: cover || '/assets/logo.png', desc: `Curated collection • ${pl}`, color: '#1e293b' };
              } else if (plConfig[pl].cover === '/assets/logo.png' && cover) {
                plConfig[pl].cover = cover;
              }
            };

            for (const t of newData.tracks) {
              if (existingIds.has(t.id)) continue;
              const nk = normTrack(t);
              const existingSame = nk !== ':::' ? normToTrack.get(nk) : null;
              if (existingSame) {
                // Merge newly assigned playlists/genres/cover onto existing catalog track
                for (const pl of (t.playlists || [])) {
                  if (!existingSame.playlists.includes(pl)) {
                    existingSame.playlists.push(pl);
                    addPlaylistToConfig(pl, existingSame.cover_url || t.cover_url);
                  }
                }
                for (const g of (t.genres || [])) {
                  if (!existingSame.genres.includes(g)) {
                    existingSame.genres.push(g);
                    if (catalog.genres[g]) catalog.genres[g].count = (catalog.genres[g].count || 0) + 1;
                  }
                }
                if (!existingSame.cover_url && t.cover_url) existingSame.cover_url = t.cover_url;
                continue;
              }
              existingIds.add(t.id);
              if (nk !== ':::') normToTrack.set(nk, t);
              uniqueNew.push(t);
            }

            if (uniqueNew.length > 0) {
              allTracks = [...uniqueNew, ...allTracks];
              for (const t of uniqueNew) {
                for (const pl of (t.playlists || [])) {
                  addPlaylistToConfig(pl, t.cover_url);
                }
                for (const g of (t.genres || [])) {
                  if (catalog.genres[g]) {
                    catalog.genres[g].count = (catalog.genres[g].count || 0) + 1;
                  } else {
                    catalog.genres[g] = { count: 1, desc: `Curated tracks representing the essence of ${g}.`, gradient: 'from-slate-800 to-zinc-900' };
                  }
                }
                if (t.year) {
                  catalog.years[t.year] = (catalog.years[t.year] || 0) + 1;
                }
                if (t.artist) {
                  const ak = t.artist.toLowerCase();
                  const existingArt = artistMap.get(ak);
                  if (existingArt) {
                    existingArt.count = (existingArt.count || 0) + 1;
                    if (!existingArt.img && t.cover_url) existingArt.img = t.cover_url;
                  } else {
                    const artObj = { name: t.artist, count: 1, img: t.cover_url || null };
                    allArtists.push(artObj);
                    artistMap.set(ak, artObj);
                  }
                }
              }
              const sortedYears = {};
              Object.keys(catalog.years).sort((a, b) => b.localeCompare(a)).forEach(y => { sortedYears[y] = catalog.years[y]; });
              catalog.years = sortedYears;
            }
          }
        };

        window._applyNewTracksData = applyNewTracksData;
        // Never block initial paint on /api/new-tracks — apply asynchronously in background
        newPromise.then(async (lateRes) => {
          if (lateRes && lateRes.ok) {
            const payload = await lateRes.json();
            _latestNewTracksPayload = payload;
            applyNewTracksData(payload);
            _cachedFreshSortedPool = null;
            updateLiveCatalogCounts();
          }
        }).catch(() => {});

        updateLiveCatalogCounts();
        const loadScn = document.getElementById('loading-screen');
        if (loadScn) loadScn.classList.add('hidden');
        document.getElementById('view-home').classList.remove('hidden');

        // Instant splash fade-out once Home is painted (zero artificial 550ms LCP lock!)
        requestAnimationFrame(() => {
          const splash = document.getElementById('app-splash-screen');
          if (splash) {
            splash.classList.add('opacity-0', 'pointer-events-none', 'scale-105');
            setTimeout(() => splash.remove(), 420);
          }
        });

        viewTracks = allTracks.slice(0, 100);
        const trackById = new Map(allTracks.map(t => [t.id, t]));
        let savedState = null;
        try {
          const rawState = localStorage.getItem('poabm_playback_state');
          if (rawState) savedState = JSON.parse(rawState);
        } catch(e) {}

        const urlParams = new URLSearchParams(window.location.search || '');
        const hashRaw = window.location.hash || '';
        const deepTrackId = urlParams.get('track') || (hashRaw.startsWith('#track=') ? decodeURIComponent(hashRaw.slice(7)) : null);
        const deepTrack = deepTrackId ? trackById.get(deepTrackId) : null;
        const lastTrackId = (deepTrack && deepTrack.id) || (savedState && savedState.trackId) || localStorage.getItem('poabm_last_track');
        const initial = (lastTrackId && trackById.get(lastTrackId)) || allTracks[0];

        if (savedState && Array.isArray(savedState.queueIds) && savedState.queueIds.length > 0) {
          playingSourcePlaylist = savedState.sourcePlaylist || null;
          playingSourceLabel = savedState.sourceLabel || playingSourcePlaylist || null;
          const restoredQueue = savedState.queueIds.map(id => trackById.get(id)).filter(Boolean);
          const restoredOrig = Array.isArray(savedState.originalQueueIds)
            ? savedState.originalQueueIds.map(id => trackById.get(id)).filter(Boolean)
            : [];
          if (restoredQueue.length > 0) {
            playingQueue = restoredQueue;
            if (restoredOrig.length > 0) {
              originalQueue = restoredOrig;
            } else if (playingSourcePlaylist) {
              const plTracks = allTracks.filter(t => t.playlists && t.playlists.includes(playingSourcePlaylist));
              originalQueue = plTracks.length > 0 ? plTracks : [...restoredQueue];
            } else {
              originalQueue = [...restoredQueue];
            }
            if (deepTrack) {
              const deepIdx = playingQueue.findIndex(t => t.id === deepTrack.id);
              if (deepIdx === -1) {
                playingQueue = [deepTrack, ...playingQueue];
                if (!originalQueue.some(t => t.id === deepTrack.id)) {
                  originalQueue = [deepTrack, ...originalQueue];
                }
                currentIndex = 0;
              } else {
                currentIndex = deepIdx;
              }
            } else {
              currentIndex = initial ? Math.max(0, playingQueue.findIndex(t => t.id === initial.id)) : 0;
            }
          } else {
            originalQueue = allTracks.filter(t => isTrackVisible(t) && !isIranianTrack(t));
            playingQueue = isShuffle && initial ? [initial, ...shuffleArray(originalQueue.filter(t => t.id !== initial.id), initial)] : [...originalQueue];
            if (deepTrack) {
              const deepIdx = playingQueue.findIndex(t => t.id === deepTrack.id);
              if (deepIdx === -1) {
                playingQueue = [deepTrack, ...playingQueue];
                if (!originalQueue.some(t => t.id === deepTrack.id)) {
                  originalQueue = [deepTrack, ...originalQueue];
                }
                currentIndex = 0;
              } else {
                currentIndex = deepIdx;
              }
            } else {
              currentIndex = initial ? Math.max(0, playingQueue.findIndex(t => t.id === initial.id)) : 0;
            }
          }
        } else {
          originalQueue = allTracks.filter(t => isTrackVisible(t) && !isIranianTrack(t));
          if (isShuffle && initial) {
            playingQueue = [initial, ...shuffleArray(originalQueue.filter(t => t.id !== initial.id), initial)];
            currentIndex = 0;
          } else {
            playingQueue = [...originalQueue];
            if (deepTrack) {
              const deepIdx = playingQueue.findIndex(t => t.id === deepTrack.id);
              if (deepIdx === -1) {
                playingQueue = [deepTrack, ...playingQueue];
                if (!originalQueue.some(t => t.id === deepTrack.id)) {
                  originalQueue = [deepTrack, ...originalQueue];
                }
                currentIndex = 0;
              } else {
                currentIndex = deepIdx;
              }
            } else {
              currentIndex = initial ? Math.max(0, playingQueue.findIndex(t => t.id === initial.id)) : 0;
            }
          }
        }

        const hash = window.location.hash || '';
        if (hash && hash.length > 1 && hash !== '#home') {
          const eqIdx = hash.indexOf('=');
          const hView = eqIdx !== -1 ? hash.slice(1, eqIdx) : hash.slice(1);
          const hParam = eqIdx !== -1 ? decodeURIComponent(hash.slice(eqIdx + 1)) : null;
          if (['home', 'vault', 'collection', 'playlist', 'artist', 'genre', 'explore', 'search', 'library', 'list'].includes(hView)) {
            navHistory = [{ view: hView, param: hParam }];
            applyRoute(hView, hParam);
          } else {
            renderHome();
          }
        } else {
          renderHome();
        }
        applyVolumeUI();
        updateShuffleRepeatUI();
        initMiniPlayerSwipe();
        ['home-highlights-strip', 'home-artists-strip', 'discovery-mood-pills'].forEach(id => {
          enableHorizontalDragScroll(document.getElementById(id));
        });
        if (initial) {
          document.getElementById('mini-cover').src = getTrackCover(initial);
          document.getElementById('mini-title').textContent = initial.title;
          document.getElementById('mini-artist').textContent = initial.artist;
          document.getElementById('fs-artwork').src = getTrackCover(initial);
          document.getElementById('fs-title').textContent = initial.title;
          document.getElementById('fs-artist').textContent = initial.artist;
          document.getElementById('fs-album').textContent = initial.album || '';
          document.getElementById('fs-total-time').textContent = initial.duration_formatted;
          const fsTgEl = document.getElementById('fs-tg-link');
          if (fsTgEl) fsTgEl.href = '#';
          const initVisPls = visiblePlaylists(initial.playlists);
          const restoredPlCol = playingSourceLabel
            ? playingSourceLabel.toUpperCase()
            : ((playingSourcePlaylist && plConfig[playingSourcePlaylist] && plConfig[playingSourcePlaylist].col)
                ? plConfig[playingSourcePlaylist].col.toUpperCase()
                : (playingSourcePlaylist ? playingSourcePlaylist.toUpperCase() : (initVisPls.length > 0 ? initVisPls[0] : 'THE MASTER VAULT')));
          document.getElementById('fs-header-subtitle').textContent = restoredPlCol;
          renderFSTags(initial);
          renderQueuePanel();
          updateHeartIcons(initial.id);
        }
        scheduleLucideIcons();
      } catch (e) {
        const splash = document.getElementById('app-splash-screen');
        if (splash) splash.remove();
        const loadScn = document.getElementById('loading-screen');
        if (loadScn) {
          loadScn.classList.remove('hidden');
          loadScn.innerHTML = `
            <div class="max-w-xs mx-auto text-center space-y-4 p-6 rounded-3xl bg-white/[0.04] border border-white/10">
              <p class="text-sm font-semibold text-rose-400">Failed to load archive</p>
              <p class="text-xs text-slate-400">Please check your connection and try again.</p>
              <button onclick="location.reload()" class="px-5 py-2.5 rounded-2xl bg-white text-black text-xs font-bold hover:bg-slate-200 transition-colors">Reload App</button>
            </div>`;
        }
      }
    }

    function updateLiveCatalogCounts() {
      const visibleTracksCount = allTracks.filter(t => !t.hidden).length;
      const activeCount = visibleTracksCount.toLocaleString();
      const visPls = visiblePlaylists(Object.keys(plConfig)).filter(p => (catalog.playlists[p] || 0) > 0);
      const roomCount = visPls.filter(p => !isHighlightPl(p)).length;
      const eraCount = visPls.filter(p => isHighlightPl(p)).length;

      const streamEl = document.getElementById('home-stream-sub');
      if (streamEl) streamEl.textContent = `Hand-picked from the vault — press play and let the sequence take over.`;
      const colCount = Object.keys(COLLECTIONS).length;
      const vaultSub = document.getElementById('vault-sub');
      if (vaultSub) vaultSub.textContent = `${colCount} collections, ${roomCount} listening rooms, and ${eraCount} eras`;
      const searchSub = document.getElementById('search-genre-sub');
      if (searchSub) searchSub.textContent = `${activeCount} tracks across ${roomCount} rooms & ${eraCount} eras`;
      const searchMoodSub = document.getElementById('search-mood-sub');
      if (searchMoodSub) searchMoodSub.textContent = `${roomCount} Curated Rooms + ${eraCount} Eras & Moods structured across musical movements`;
    }

    function safeEnc(str) {
      return encodeURIComponent(str || '').replace(/'/g, '%27').replace(/"/g, '%22');
    }
    function escHtml(str) {
      return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    const COVER_VERSION = 'v=11';
    function getPlaylistCover(plName) {
      if (!plName) return '/assets/logo.png?v=5';
      let base = '';
      if (plConfig[plName] && plConfig[plName].cover) base = plConfig[plName].cover;
      else {
        const matchKey = Object.keys(plConfig).find(k => k.toLowerCase() === plName.toLowerCase());
        if (matchKey && plConfig[matchKey] && plConfig[matchKey].cover) base = plConfig[matchKey].cover;
        else {
          const slug = plName.toLowerCase().replace(/ & /g, '_').replace(/ /g, '_').replace(/\+/g, '').replace(/[\(\)\-]/g, '').replace(/_+/g, '_');
          base = `/assets/covers/${slug}.jpg`;
        }
      }
      return base.includes('?') ? base : `${base}?${COVER_VERSION}`;
    }

    function getPlaylistCoverThumb(plName) {
      const full = getPlaylistCover(plName);
      if (!full.includes('/assets/covers/') || !full.includes('.jpg')) return full;
      return full.replace('/assets/covers/', '/assets/covers/thumb/').replace('.jpg', '.webp');
    }

    const PLAYLIST_COVER_META = {"Trip The Light Fantastic": {"artist": "Romy", "accent": "#e4c08a"}, "Parisian Touch": {"artist": "Daft Punk", "accent": "#e4c08a"}, "Indie Euphoria": {"artist": "The 1975", "accent": "#e1bb9c"}, "Velvet Dancefloor": {"artist": "Jessie Ware", "accent": "#e19ca4"}, "Afterhours 2AM": {"artist": "Jamie xx", "accent": "#c2e19c"}, "Midnight Chrome": {"artist": "Kavinsky", "accent": "#9cbce1"}, "Warehouse 90s": {"artist": "The Chemical Brothers", "accent": "#e1b89c"}, "Neon & New Wave": {"artist": "Depeche Mode", "accent": "#e4c08a"}, "Kinetic Indie": {"artist": "Fontaines D.C.", "accent": "#e4c08a"}, "Albion & Britrock": {"artist": "Oasis", "accent": "#9cb6e1"}, "Astral & Psychedelic": {"artist": "Tame Impala", "accent": "#9cc7e1"}, "The Prog Odyssey": {"artist": "Opeth", "accent": "#e1c39c"}, "Desert Fuzz": {"artist": "Queens of the Stone Age", "accent": "#9ce1e0"}, "Shadowplay": {"artist": "Interpol", "accent": "#e4c08a"}, "Obsidian Mass": {"artist": "Rammstein", "accent": "#e4c08a"}, "Classic Rock & Roots": {"artist": "David Bowie", "accent": "#e4c08a"}, "Haze & Shoegaze": {"artist": "Slowdive", "accent": "#e1a89c"}, "Punk & 90s Alt": {"artist": "Nirvana", "accent": "#e1bd9c"}, "Tears of Solitude": {"artist": "Nick Cave", "accent": "#e4c08a"}, "Melancholic Muses": {"artist": "Mitski", "accent": "#e4c08a"}, "Heartstrings": {"artist": "Foo Fighters", "accent": "#e4c08a"}, "Rain & Cigarettes": {"artist": "Lou Reed", "accent": "#e4c08a"}, "Dark Americana": {"artist": "Father John Misty", "accent": "#e19f9c"}, "Bedroom Reverie": {"artist": "Clairo", "accent": "#e1b69c"}, "Subterranean 3AM": {"artist": "Thom Yorke", "accent": "#e4c08a"}, "Organic Electronica": {"artist": "Bonobo", "accent": "#e1c59c"}, "Quietude": {"artist": "Ólafur Arnalds", "accent": "#9cc6e1"}, "Jupiter Jazz": {"artist": "Sade", "accent": "#e4c08a"}, "Velvet Soul & R&B": {"artist": "The Weeknd", "accent": "#e4c08a"}, "Concrete & Cadence": {"artist": "Kendrick Lamar", "accent": "#e19ca4"}, "Poetic & Nocturnal Rap": {"artist": "Little Simz", "accent": "#e1ae9c"}, "Strange Frequencies": {"artist": "FKA twigs", "accent": "#e1b69c"}, "Sunlit Sirens": {"artist": "Lana Del Rey", "accent": "#e4c08a"}, "Grand Odysseys": {"artist": "Pink Floyd", "accent": "#e4c08a"}, "City Pop": {"artist": "Miki Matsubara", "accent": "#e1a59c"}, "Avant-Latino": {"artist": "ROSALÍA", "accent": "#e1c49c"}, "Chansons": {"artist": "Stromae", "accent": "#e4c08a"}, "Reimagined": {"artist": "James Blake", "accent": "#e19ca1"}, "Cinema & Scores": {"artist": "Michael Kiwanuka", "accent": "#9cc1e1"}, "Persian Classics": {"artist": "Googoosh", "accent": "#e1a79c"}, "Persian Indie & Alt": {"artist": "Shahin Najafi", "accent": "#e4c08a"}, "Persian Rap": {"artist": "Hichkas", "accent": "#e4c08a"}, "Duets & Broken Hearts": {"artists": ["Nick Cave", "PJ Harvey"], "accent": "#a89ce1"}, "3AM Piano & Rain": {"artist": "Nils Frahm", "accent": "#e1b99c"}, "One-Take & Studio Sessions": {"artist": "Phoebe Bridgers", "accent": "#9cbbe1"}, "2026": {"artist": "Charli xcx", "accent": "#e4c08a"}, "2025": {"artist": "Ethel Cain", "accent": "#cde19c"}, "2024": {"artist": "St. Vincent", "accent": "#e1bb9c"}, "2023": {"artist": "Caroline Polachek", "accent": "#e1b59c"}, "2022": {"artist": "Cat Power", "accent": "#e4c08a"}, "2021": {"artist": "Damon Albarn", "accent": "#9cc4e1"}, "2020": {"artist": "The Strokes", "accent": "#e1c99c"}, "2019": {"artist": "Weyes Blood", "accent": "#9cc5e1"}, "2018": {"artist": "Florence + The Machine", "accent": "#e1a69c"}, "2017": {"artist": "Liam Gallagher", "accent": "#e1aa9c"}, "2016": {"artist": "Childish Gambino", "accent": "#e1b59c"}, "2015": {"artist": "Sufjan Stevens", "accent": "#e19ca6"}, "2014": {"artist": "Damien Rice", "accent": "#e1b89c"}, "2013": {"artist": "Arctic Monkeys", "accent": "#e1d79c"}, "2012": {"artist": "Mac DeMarco", "accent": "#e1c29c"}, "2011": {"artist": "Björk", "accent": "#e1c79c"}, "2010": {"artist": "Beach House", "accent": "#e4c08a"}, "2000s": {"artist": "Muse", "accent": "#9cade1"}, "90s": {"artist": "Fiona Apple", "accent": "#e4c08a"}, "Classics": {"artist": "The Smiths", "accent": "#e19cb8"}};

    function getPlaylistAccent(plName) {
      return (PLAYLIST_COVER_META[plName] && PLAYLIST_COVER_META[plName].accent) || '#e4c08a';
    }

    function resolveCatalogArtistTarget(displayName) {
      if (!displayName || !Array.isArray(allArtists) || !allArtists.length) return displayName;
      const low = displayName.toLowerCase();
      const exact = allArtists.find(a => (a.name || '').toLowerCase() === low);
      if (exact) return exact.name;
      const partial = allArtists.find(a => (a.name || '').toLowerCase().includes(low));
      return partial ? partial.name : displayName;
    }

    const _roomTopArtistsCache = {};
    function getRoomCaptionHtml(plName, count, maxArtists = 1) {
      const meta = PLAYLIST_COVER_META[plName];
      let artistList = (meta && Array.isArray(meta.artists) && meta.artists.length)
        ? meta.artists
        : (meta && meta.artist ? [meta.artist] : []);
      if (!artistList.length) {
        if (!_roomTopArtistsCache[plName]) {
          const counts = new Map();
          for (let i = 0; i < allTracks.length; i++) {
            const t = allTracks[i];
            if (!t.playlists || !t.playlists.includes(plName)) continue;
            const a = (t.artist || '').split(',')[0].trim();
            if (!a) continue;
            counts.set(a, (counts.get(a) || 0) + 1);
          }
          _roomTopArtistsCache[plName] = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 1).map(x => x[0]);
        }
        artistList = _roomTopArtistsCache[plName] || [];
      }
      if (!artistList.length) return '';
      const linksHtml = artistList.map(name => {
        const target = resolveCatalogArtistTarget(name);
        return `<button type="button" onclick="event.stopPropagation(); navigateTo('artist', '${safeEnc(target)}')" class="room-artist-link is-cover-artist" title="${escHtml(name)}">${escHtml(name)}</button>`;
      }).join('<span class="text-slate-500 text-[11px] mx-0.5">&amp;</span>');
      return `<div class="room-caption-line"><span class="room-feat-prefix">Feat.</span>${linksHtml}</div>`;
    }

    function handleCoverFallback(img, rawPlName) {
      if (!img || img.dataset.fallbackApplied) return;
      img.dataset.fallbackApplied = 'true';
      const plName = decodeURIComponent(rawPlName);
      const conf = plConfig[plName] || {};
      const colName = conf.col || 'The Master Vault';
      const col = (typeof COLLECTIONS !== 'undefined' && COLLECTIONS[colName]) ? COLLECTIONS[colName] : {};
      const grad = col.gradient || 'from-indigo-950 to-brand-950';
      const colColor = conf.color || col.color || '#fbbf24';

      const wrapper = document.createElement('div');
      wrapper.className = img.className + ` relative overflow-hidden bg-gradient-to-br ${grad} p-3 flex flex-col justify-between border border-white/10 select-none`;
      wrapper.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="text-[8px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full" style="background: ${colColor}20; color: ${colColor}; border: 1px solid ${colColor}40;">${escHtml(colName)}</span>
          <i data-lucide="disc" class="w-3.5 h-3.5 opacity-40 text-white"></i>
        </div>
        <div>
          <h4 class="text-xs sm:text-sm font-black text-white tracking-tight leading-tight line-clamp-2">${escHtml(plName)}</h4>
        </div>
      `;
      if (img.parentNode) {
        img.parentNode.replaceChild(wrapper, img);
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }
    }

    function getTrackCoverFallback(playlistsJoined) {
      if (playlistsJoined) {
        try {
          const pls = decodeURIComponent(playlistsJoined).split(';');
          for (const pl of pls) {
            const cov = getPlaylistCover(pl);
            if (cov && cov !== '/assets/logo.png') return cov;
          }
        } catch (e) {}
      }
      return '/assets/logo.png';
    }

    const PROXYABLE_COVER_HOST_RE = /(?:^|\.)(?:dzcdn\.net|mzstatic\.com|scdn\.co|genius\.com|fastly\.net)$/i;
    function proxyCoverUrl(url) {
      if (!url || typeof url !== 'string') return url;
      if (window.location.protocol === 'file:' || url.startsWith('/') || url.startsWith('data:')) return url;
      try {
        const u = new URL(url);
        if (u.protocol === 'https:' && PROXYABLE_COVER_HOST_RE.test(u.hostname)) {
          return `/api/cover?url=${encodeURIComponent(url)}`;
        }
      } catch(e) {}
      return url;
    }

    function getTrackCover(track) {
      if (!track) return '/assets/logo.png';
      if (track.cover_url && !track.cover_url.includes('default') && (track.cover_url.startsWith('http') || track.cover_url.startsWith('/'))) {
        return proxyCoverUrl(track.cover_url);
      }
      if (track.playlists && track.playlists.length > 0) {
        for (const pl of track.playlists) {
          if (!HIDDEN_PLAYLISTS.has(pl)) {
            const cov = getPlaylistCover(pl);
            if (cov && cov !== '/assets/logo.png') return cov;
          }
        }
      }
      return '/assets/logo.png';
    }
    function getArtistAvatarFallback(name) {
      const clean = (name || 'Artist').trim();
      const words = clean.split(/\s+/);
      const initials = words.length > 1
        ? (words[0][0] + words[1][0]).toUpperCase()
        : clean.slice(0, 2).toUpperCase();
      let hash = 0;
      for (let i = 0; i < clean.length; i++) hash = clean.charCodeAt(i) + ((hash << 5) - hash);
      const hue1 = Math.abs(hash) % 360;
      const hue2 = (hue1 + 65) % 360;

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
        <defs>
          <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="hsl(${hue1}, 75%, 28%)" />
            <stop offset="100%" stop-color="hsl(${hue2}, 85%, 14%)" />
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#g)" />
        <circle cx="80" cy="80" r="76" stroke="rgba(255,255,255,0.18)" stroke-width="2" fill="none" />
        <text x="50%" y="54%" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="52" fill="#ffffff" text-anchor="middle" dominant-baseline="middle" letter-spacing="-1">${initials}</text>
      </svg>`;
      return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
    }

    function getArtistImage(artistName) {
      if (!artistName) return getArtistAvatarFallback('Artist');
      const found = allArtists.find(a => a.name.toLowerCase() === artistName.toLowerCase());
      if (found && found.img) return proxyCoverUrl(found.img);
      const track = allTracks.find(t => t.artist.toLowerCase() === artistName.toLowerCase() && t.cover_url);
      return track ? proxyCoverUrl(track.cover_url) : getArtistAvatarFallback(artistName);
    }

    let isRestoringPopstate = false;
    function switchTab(tab, subtab = null) {
      haptic('light');
      navHistory = [{ view: tab, param: subtab }];
      applyRoute(tab, subtab, true);
    }
    function navigateTo(view, param = null) {
      haptic('light');
      const decoded = param ? decodeURIComponent(param) : null;
      const fsEl = document.getElementById('fullscreen-player');
      const fromPlayer = fsEl && !fsEl.classList.contains('translate-y-full');
      navHistory.push({ view, param: decoded, fromPlayer });
      applyRoute(view, decoded, true);
    }
    function navigateBack() {
      if (navHistory.length > 1) {
        const popped = navHistory.pop();
        const prev = navHistory[navHistory.length - 1];
        applyRoute(prev.view, prev.param, false);
        if (popped && popped.fromPlayer && typeof openFullScreenPlayer === 'function') {
          openFullScreenPlayer();
        }
      } else {
        applyRoute('home', null, false);
      }
    }

    window.addEventListener('popstate', () => {
      const hash = window.location.hash || '#home';
      const eqIdx = hash.indexOf('=');
      const hView = eqIdx !== -1 ? hash.slice(1, eqIdx) : hash.slice(1);
      const hParam = eqIdx !== -1 ? decodeURIComponent(hash.slice(eqIdx + 1)) : null;
      if (['home', 'vault', 'collection', 'playlist', 'artist', 'genre', 'explore', 'search', 'library', 'list'].includes(hView)) {
        if (navHistory.length > 1) navHistory.pop();
        else navHistory = [{ view: hView, param: hParam }];
        applyRoute(hView, hParam, false);
      }
    });

    function applyRoute(view, param, pushHistory = false) {
      currentView = (view === 'explore') ? 'search' : view;
      const newHash = param ? `#${view}=${encodeURIComponent(param)}` : `#${view}`;
      if (window.location.hash !== newHash) {
        try {
          if (pushHistory) history.pushState({ view, param }, '', newHash);
          else history.replaceState({ view, param }, '', newHash);
        } catch(e) { window.location.hash = newHash; }
      }
      const targetDomView = (view === 'search' || view === 'explore') ? 'explore' : view;
      ['home', 'vault', 'collection', 'playlist', 'artist', 'genre', 'explore', 'library', 'list'].forEach(v => {
        const el = document.getElementById(`view-${v}`);
        if (el) el.classList.toggle('hidden', v !== targetDomView);
      });
      const isRootTab = ['home', 'vault', 'search', 'explore', 'library'].includes(view);
      document.getElementById('btn-nav-back').classList.toggle('hidden', isRootTab);
      const topBrand = document.getElementById('top-bar-brand');
      if (topBrand) topBrand.classList.toggle('hidden', !isRootTab);
      if (tg) {
        if (isRootTab) tg.BackButton.hide();
        else tg.BackButton.show();
      }
      ['home', 'vault', 'search', 'library'].forEach(t => {
        const isActive = (view === t) ||
          (t === 'vault' && ['vault', 'collection'].includes(view)) ||
          (t === 'search' && ['explore', 'search', 'genre'].includes(view)) ||
          (t === 'library' && ['library'].includes(view));
        [document.getElementById(`nav-btn-${t}`), document.getElementById(`desk-nav-${t}`)].forEach(btn => {
          if (!btn) return;
          btn.classList.toggle('text-white', isActive);
          btn.classList.toggle('bg-white/10', isActive);
          btn.classList.toggle('border-white/10', isActive);
          btn.classList.toggle('shadow-sm', isActive);
          btn.classList.toggle('text-slate-400', !isActive);
          btn.classList.toggle('border-transparent', !isActive);
          if (isActive) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
        });
      });
      window.scrollTo({ top: 0, behavior: 'instant' });

      if (view === 'home') { updateAmbientGlow('#334155'); renderHome(); }
      else {
        const renderTargetView = () => {
          if (view === 'vault') { updateAmbientGlow('#1e1b4b'); renderVaultBrowser(param || currentVaultSubtab); }
          else if (view === 'collection') { renderCollectionDetail(param); }
          else if (view === 'explore' || view === 'search') {
            updateAmbientGlow('#1e293b');
            renderExploreGenres();
            if (exSearchInput && exSearchInput.value.trim()) exSearchInput.dispatchEvent(new Event('input'));
          }
          else if (view === 'library') { updateAmbientGlow('#1f2937'); switchLibrarySubtab(param || currentLibTab); }
          else if (view === 'playlist') renderPlaylistDetail(param);
          else if (view === 'artist') renderArtistDetail(param);
          else if (view === 'genre') renderGenreDetail(param);
          else if (view === 'list') renderListView(param);
        };
        if (!catalogFullReady && catalogFullPromise) {
          ensureFullCatalogReady().then(renderTargetView);
        } else {
          renderTargetView();
        }
      }
    }

    const SHOW_YEARLY_HIGHLIGHTS = true;
    let HIDDEN_PLAYLISTS = new Set([]);
    const IRANIAN_PLAYLISTS = new Set(['Persian Classics', 'Persian Indie & Alt', 'Persian Rap']);
    const isIranianTrack = (t) => Boolean(t && Array.isArray(t.playlists) && t.playlists.some(p => IRANIAN_PLAYLISTS.has(p)));
    const visiblePlaylists = (list) => (list || []).filter(pl => !HIDDEN_PLAYLISTS.has(pl));
    const isTrackVisible = (t) => {
      if (!t || t.hidden) return false;
      if (HIDDEN_PLAYLISTS && HIDDEN_PLAYLISTS.size > 0 && Array.isArray(t.playlists) && t.playlists.length > 0) {
        if (t.playlists.every(p => HIDDEN_PLAYLISTS.has(p))) return false;
      }
      return true;
    };

    const isHighlightPl = pl => /^(20\d{2}|2000s|90s|Classics)(\s+Highlights?)?$|^80s\s*&\s*Earlier$/i.test(pl);

    function highlightSortKey(pl) {
      const m = pl.match(/^(20\d{2})(\s+Highlights?)?$/i);
      if (m) return Number(m[1]);
      if (/^2000s/i.test(pl)) return 2000;
      if (/^90s/i.test(pl)) return 1990;
      if (/^80s|Classics/i.test(pl)) return 1980;
      return 0;
    }

    function recordRecentPlaylist(plName) {
      if (!plName) return;
      try {
        let recents = JSON.parse(localStorage.getItem('poabm_recent_playlists') || '[]');
        recents = recents.filter(p => p !== plName);
        recents.unshift(plName);
        if (recents.length > 12) recents = recents.slice(0, 12);
        localStorage.setItem('poabm_recent_playlists', JSON.stringify(recents));
      } catch (e) {}
    }

    async function playPlaylistDirectly(plName) {
      if (!catalogFullReady && catalogFullPromise) await ensureFullCatalogReady();
      let name = decodeURIComponent(plName || '');
      name = resolveRoomName(name);
      playingSourcePlaylist = name;
      playingSourceLabel = name;
      let tracks = allTracks.filter(t => !t.hidden && t.playlists && t.playlists.includes(name));
      if (!tracks.length) {
        const yr = parseInt(name, 10);
        if (!isNaN(yr)) {
          tracks = allTracks.filter(t => isTrackVisible(t) && String(t.year) === String(yr));
        }
      }
      if (!tracks.length) {
        showToast(`No tracks in ${name}`);
        return;
      }
      tracks = paceCuratedOrder(tracks, name);
      haptic('medium');
      recordRecentPlaylist(name);
      renderHomeQuickGrid();
      renderCollectionsGrid();

      originalQueue = [...tracks];
      playingQueue = isShuffle ? shuffleArray([...tracks]) : [...tracks];
      currentIndex = 0;
      loadTrack(playingQueue[0]);
      audioEl.play().catch(() => {});
    }

    function addTrackToQueue(e, trackId) {
      if (e) e.stopPropagation();
      haptic('light');
      const track = allTracks.find(t => t.id === trackId);
      if (!track) return;
      if (!playingQueue.length) {
        playingQueue = [track];
        currentIndex = 0;
        loadTrack(track);
        audioEl.play().catch(() => {});
        return;
      }
      const before = playingQueue.slice(0, currentIndex + 1);
      const after = playingQueue.slice(currentIndex + 1).filter(t => t.id !== track.id);
      playingQueue = [...before, track, ...after];
      if (!isShuffle) originalQueue = [...playingQueue];
      renderQueuePanel();
      showToast(`Added to Up Next: ${track.title}`);
    }



