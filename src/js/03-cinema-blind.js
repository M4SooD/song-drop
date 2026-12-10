    // === THE SCREENING ROOM (16:9 Live Performances & Music Videos) ===
    let visualsCatalog = null;
    let activeCinemaTab = 'live';
    let cinemaRotationOffset = { live: 0, videos: 0 };
    let currentCinemaList = [];
    let currentCinemaIdx = 0;

    async function ensureVisualsLoaded() {
      if (visualsCatalog) return visualsCatalog;
      try {
        const res = await fetch('/data/visuals.json?v=5');
        if (res.ok) visualsCatalog = await res.json();
      } catch (e) {}
      if (!visualsCatalog) visualsCatalog = { live: [], videos: [] };
      return visualsCatalog;
    }

    function setCinemaTab(tab) {
      activeCinemaTab = tab === 'videos' ? 'videos' : 'live';
      const lBtn = document.getElementById('cinema-tab-live');
      const vBtn = document.getElementById('cinema-tab-videos');
      if (lBtn) { lBtn.classList.toggle('active', activeCinemaTab === 'live'); lBtn.setAttribute('aria-selected', activeCinemaTab === 'live' ? 'true' : 'false'); }
      if (vBtn) { vBtn.classList.toggle('active', activeCinemaTab === 'videos'); vBtn.setAttribute('aria-selected', activeCinemaTab === 'videos' ? 'true' : 'false'); }
      renderHomeCinema();
      resetRailScroll(document.getElementById('home-cinema-rail'), true);
    }

    function rotateHomeCinema() {
      haptic('light');
      cinemaRotationOffset[activeCinemaTab] = (cinemaRotationOffset[activeCinemaTab] || 0) + 1;
      const btn = document.getElementById('btn-rotate-cinema');
      if (btn) { btn.style.transform = 'rotate(180deg)'; setTimeout(() => { btn.style.transform = ''; }, 240); }
      renderHomeCinema(true);
    }

    function handleCinemaThumbLoad(img) {
      if (!img || img.dataset.thumbStage === 'mq' || img.dataset.thumbStage === 'fallback') return;
      if (img.naturalWidth <= 120) {
        img.dataset.thumbStage = 'mq';
        img.src = `https://i.ytimg.com/vi/${encodeURIComponent(img.dataset.vid || '')}/mqdefault.jpg`;
      }
    }
    function handleCinemaThumbError(img) {
      if (!img) return;
      if (img.dataset.thumbStage !== 'mq' && img.dataset.thumbStage !== 'fallback' && img.dataset.vid) {
        img.dataset.thumbStage = 'mq';
        img.src = `https://i.ytimg.com/vi/${encodeURIComponent(img.dataset.vid)}/mqdefault.jpg`;
        return;
      }
      if (img.dataset.thumbStage !== 'fallback') {
        img.dataset.thumbStage = 'fallback';
        img.src = '/assets/logo.png?v=5';
      }
    }

    const _homeCinemaSessionBatch = {};
    function pickFreshCinemaBatch(pool, tabKey, forceNew = false) {
      if (!forceNew && _homeCinemaSessionBatch[tabKey] && _homeCinemaSessionBatch[tabKey].length) {
        return _homeCinemaSessionBatch[tabKey];
      }
      const storeKey = `poabm_seen_cinema_${tabKey}`;
      let seen = [];
      try {
        const raw = localStorage.getItem(storeKey);
        if (raw) seen = JSON.parse(raw);
        if (!Array.isArray(seen)) seen = [];
      } catch (e) { seen = []; }
      const seenSet = new Set(seen);
      let unseen = pool.filter(v => v && v.id && !seenSet.has(v.id));
      if (unseen.length < 3) {
        // User cycled through all ~250 screenings — reset history cleanly
        seen = [];
        unseen = [...pool];
      }
      // True Fisher-Yates shuffle so every app open shows completely fresh screenings
      for (let i = unseen.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = unseen[i]; unseen[i] = unseen[j]; unseen[j] = tmp;
      }
      // Put ALL unseen + remaining shuffled videos in the queue so Next plays through all ~250+ screenings!
      const rest = pool.filter(v => v && v.id && seenSet.has(v.id));
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = rest[i]; rest[i] = rest[j]; rest[j] = tmp;
      }
      const picked = [...unseen, ...rest];
      const shownIds = picked.slice(0, 3).map(v => v.id);
      const nextSeen = [...seen, ...shownIds].slice(-300);
      try { localStorage.setItem(storeKey, JSON.stringify(nextSeen)); } catch (e) {}
      _homeCinemaSessionBatch[tabKey] = picked;
      return picked;
    }

    let _homeCinemaObserver = null;
    let _homeCinemaLoaded = false;

    function scheduleHomeCinemaLoad() {
      if (_homeCinemaLoaded) { renderHomeCinema(false); return; }
      const sec = document.getElementById('home-cinema-section');
      if (!sec || !('IntersectionObserver' in window)) {
        _homeCinemaLoaded = true;
        renderHomeCinema(false);
        return;
      }
      if (_homeCinemaObserver) return;
      _homeCinemaObserver = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) {
          _homeCinemaObserver.disconnect();
          _homeCinemaObserver = null;
          _homeCinemaLoaded = true;
          renderHomeCinema(false);
        }
      }, { rootMargin: '260px 0px' });
      _homeCinemaObserver.observe(sec);
    }

    async function renderHomeCinema(forceNew = false) {
      const rail = document.getElementById('home-cinema-rail');
      const sec = document.getElementById('home-cinema-section');
      if (!rail) return;
      _homeCinemaLoaded = true;
      const data = await ensureVisualsLoaded();
      const totalVisuals = (data.live || []).length + (data.videos || []).length;
      const allVisLbl = document.getElementById('home-all-visuals-label');
      if (allVisLbl && totalVisuals > 0) allVisLbl.textContent = `All ${totalVisuals}`;
      const pool = activeCinemaTab === 'videos' ? (data.videos || []) : (data.live || []);
      if (!pool.length) { if (sec) sec.classList.add('hidden'); return; }
      if (sec) sec.classList.remove('hidden');

      currentCinemaList = pickFreshCinemaBatch(pool, activeCinemaTab, forceNew);
      const shown = currentCinemaList.slice(0, 6);
      const badgeLabel = activeCinemaTab === 'videos' ? 'FILM' : 'LIVE';

      rail.innerHTML = shown.map((v, i) => `
        <div onclick="openCinemaModal(${i})" class="cinema-card group">
          <div class="cinema-thumb-wrap">
            <img loading="lazy" decoding="async" width="480" height="270" data-vid="${escHtml(v.id)}" src="https://i.ytimg.com/vi/${escHtml(v.id)}/hqdefault.jpg" onload="handleCinemaThumbLoad(this)" onerror="handleCinemaThumbError(this)" alt="${escHtml(v.t)}">
            <div class="cinema-vignette"></div>
            <div class="cover-top-bar">
              <span class="cover-count-pill" style="letter-spacing:0.12em;">${badgeLabel}</span>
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
      if (!rail.dataset.dragBound) {
        rail.dataset.dragBound = '1';
        enableHorizontalDragScroll(rail);
      }
      scheduleLucideIcons();
    }

    // === NATIVE IN-APP SCREENING ROOM CINEMA ENGINE (YouTube IFrame API with Custom Controls & True Fullscreen) ===
    let cinemaPlayer = null;
    let cinemaApiReady = false;
    let cinemaPendingId = null;
    let cinemaTickTimer = null;
    let cinemaFlashTimer = null;
    let cinemaLoadGuardTimer = null;

    function ensureYouTubeApiLoaded() {
      if (window.YT && window.YT.Player) { cinemaApiReady = true; return; }
      if (document.getElementById('yt-iframe-api-script')) return;
      const tag = document.createElement('script');
      tag.id = 'yt-iframe-api-script';
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => {
        showToast('Video player blocked on this network — tap External ↗');
      };
      document.head.appendChild(tag);
      if (cinemaLoadGuardTimer) clearTimeout(cinemaLoadGuardTimer);
      cinemaLoadGuardTimer = setTimeout(() => {
        if (!cinemaApiReady) {
          showToast('YouTube player taking long — tap External ↗ if needed');
        }
      }, 6000);
    }

    window.onYouTubeIframeAPIReady = function() {
      cinemaApiReady = true;
      if (cinemaPendingId) {
        const vid = cinemaPendingId;
        cinemaPendingId = null;
        mountCinemaPlayer(vid);
      }
    };

    function fmtCinemaSec(sec) {
      const s = Math.max(0, Math.floor(sec || 0));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${r < 10 ? '0' : ''}${r}`;
    }

    function updateCinemaPlayUi(isPlaying) {
      const btn = document.getElementById('cinema-btn-play');
      const shield = document.getElementById('cinema-click-shield');
      const center = document.getElementById('cinema-center-flash');
      if (shield) shield.classList.toggle('is-paused', !isPlaying);
      if (!isPlaying && center) {
        center.innerHTML = '<i data-lucide="play" class="w-7 h-7 fill-current ml-0.5" aria-hidden="true"></i>';
      }
      if (btn) {
        btn.innerHTML = isPlaying
          ? '<i data-lucide="pause" class="w-4 h-4 fill-current" aria-hidden="true"></i>'
          : '<i data-lucide="play" class="w-4 h-4 fill-current ml-0.5" aria-hidden="true"></i>';
      }
      const miniPlayBtn = document.getElementById('cinema-mini-play-btn');
      if (miniPlayBtn) {
        miniPlayBtn.innerHTML = isPlaying
          ? '<i data-lucide="pause" class="w-3.5 h-3.5 fill-current" aria-hidden="true"></i>'
          : '<i data-lucide="play" class="w-3.5 h-3.5 fill-current ml-0.5" aria-hidden="true"></i>';
      }
      scheduleLucideIcons();
    }

    function flashCinemaCenterIcon(isPlaying) {
      const el = document.getElementById('cinema-center-flash');
      if (!el) return;
      el.innerHTML = isPlaying
        ? '<i data-lucide="play" class="w-7 h-7 fill-current ml-0.5" aria-hidden="true"></i>'
        : '<i data-lucide="pause" class="w-7 h-7 fill-current" aria-hidden="true"></i>';
      scheduleLucideIcons();
      el.classList.add('show');
      if (cinemaFlashTimer) clearTimeout(cinemaFlashTimer);
      cinemaFlashTimer = setTimeout(() => el.classList.remove('show'), 520);
    }

    function startCinemaTicker() {
      if (cinemaTickTimer) clearInterval(cinemaTickTimer);
      cinemaTickTimer = setInterval(() => {
        if (!cinemaPlayer || typeof cinemaPlayer.getCurrentTime !== 'function') return;
        const cur = cinemaPlayer.getCurrentTime() || 0;
        const dur = cinemaPlayer.getDuration() || 0;
        const rng = document.getElementById('cinema-seek');
        const tc = document.getElementById('cinema-timecode');
        if (rng && dur > 0) rng.value = String(Math.round((cur / dur) * 1000));
        if (tc) tc.textContent = `${fmtCinemaSec(cur)} / ${fmtCinemaSec(dur)}`;
      }, 450);
    }

    function mountCinemaPlayer(videoId) {
      const host = document.getElementById('cinema-yt-player');
      if (!host) return;
      if (cinemaPlayer && typeof cinemaPlayer.loadVideoById === 'function') {
        try { cinemaPlayer.loadVideoById(videoId); startCinemaTicker(); return; } catch (e) {}
      }
      host.innerHTML = '';
      cinemaPlayer = new window.YT.Player('cinema-yt-player', {
        videoId: videoId,
        playerVars: {
          autoplay: 1,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          iv_load_policy: 3,
          cc_load_policy: 0,
          fs: 0,
          disablekb: 1,
          playsinline: 1,
          origin: window.location.origin
        },
        events: {
          onReady: (e) => {
            try { e.target.unloadModule('captions'); e.target.unloadModule('cc'); } catch (_) {}
            try { e.target.playVideo(); } catch (err) {}
            startCinemaTicker();
          },
          onStateChange: (e) => {
            const st = e.data;
            try { e.target.unloadModule('captions'); e.target.unloadModule('cc'); } catch (_) {}
            if (st === 1) {
              updateCinemaPlayUi(true);
              startCinemaTicker();
              resetCinemaFsIdle();
            } else if (st === 2 || st === -1) {
              updateCinemaPlayUi(false);
              if (cinemaTickTimer) { clearInterval(cinemaTickTimer); cinemaTickTimer = null; }
              clearCinemaFsIdle();
            } else if (st === 0) {
              stepCinemaVideo(1);
            }
          },
          onError: (e) => {
            updateCinemaPlayUi(false);
            showToast('Video unavailable in embed — tap External ↗ or Next');
          }
        }
      });
    }

    function toggleCinemaPlay() {
      if (!cinemaPlayer || typeof cinemaPlayer.getPlayerState !== 'function') return;
      const st = cinemaPlayer.getPlayerState();
      if (st === 1) {
        cinemaPlayer.pauseVideo();
        updateCinemaPlayUi(false);
        flashCinemaCenterIcon(false);
      } else {
        cinemaPlayer.playVideo();
        updateCinemaPlayUi(true);
        flashCinemaCenterIcon(true);
      }
    }

    function toggleCinemaMute() {
      if (!cinemaPlayer || typeof cinemaPlayer.isMuted !== 'function') return;
      const btn = document.getElementById('cinema-btn-mute');
      if (cinemaPlayer.isMuted()) {
        cinemaPlayer.unMute();
        if (btn) btn.innerHTML = '<i data-lucide="volume-2" class="w-4 h-4" aria-hidden="true"></i>';
      } else {
        cinemaPlayer.mute();
        if (btn) btn.innerHTML = '<i data-lucide="volume-x" class="w-4 h-4" aria-hidden="true"></i>';
      }
      scheduleLucideIcons();
    }

    function seekCinemaVideo(val) {
      if (!cinemaPlayer || typeof cinemaPlayer.getDuration !== 'function') return;
      const dur = cinemaPlayer.getDuration() || 0;
      if (dur > 0) cinemaPlayer.seekTo((Number(val) / 1000) * dur, true);
    }

    let cinemaFsIdleTimer = null;
    function clearCinemaFsIdle() {
      const box = document.getElementById('cinema-modal-box');
      if (box) box.classList.remove('fs-idle');
      if (cinemaFsIdleTimer) { clearTimeout(cinemaFsIdleTimer); cinemaFsIdleTimer = null; }
    }
    function resetCinemaFsIdle() {
      const box = document.getElementById('cinema-modal-box');
      if (!box) return;
      box.classList.remove('fs-idle');
      if (cinemaFsIdleTimer) clearTimeout(cinemaFsIdleTimer);
      const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || box.classList.contains('is-theater-fs'));
      if (isFs) {
        cinemaFsIdleTimer = setTimeout(() => {
          if (cinemaPlayer && typeof cinemaPlayer.getPlayerState === 'function' && cinemaPlayer.getPlayerState() === 1) {
            box.classList.add('fs-idle');
          }
        }, 2500);
      }
    }

    function toggleCinemaMinimize(forceMin = null) {
      const modal = document.getElementById('cinema-modal');
      const box = document.getElementById('cinema-modal-box');
      if (!modal) return;
      const shouldMin = forceMin !== null ? forceMin : !modal.classList.contains('is-minimized');
      if (shouldMin) {
        if (box) box.classList.remove('is-theater-fs', 'fs-idle');
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      }
      modal.classList.toggle('is-minimized', shouldMin);
      document.body.classList.toggle('cinema-pip-active', shouldMin);
      triggerCinemaChromeMask(3200);
      scheduleLucideIcons();
    }

    function setCinemaQuality(q) {
      if (!cinemaPlayer) return;
      try {
        if (typeof cinemaPlayer.setPlaybackQualityRange === 'function') {
          cinemaPlayer.setPlaybackQualityRange(q, q);
        }
        if (typeof cinemaPlayer.setPlaybackQuality === 'function') {
          cinemaPlayer.setPlaybackQuality(q);
        }
        const qLabels = { default: 'Auto', highres: '4K', hd2160: '2160p', hd1440: '1440p', hd1080: '1080p', hd720: '720p', large: '480p', medium: '360p', small: '240p', tiny: '144p' };
        showToast(`Quality preference: ${qLabels[q] || q}`);
      } catch (e) {}
    }

    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) clearCinemaFsIdle(); });
    document.addEventListener('webkitfullscreenchange', () => { if (!document.webkitFullscreenElement) clearCinemaFsIdle(); });

    function toggleCinemaFullscreen() {
      const modal = document.getElementById('cinema-modal');
      const box = document.getElementById('cinema-modal-box');
      if (!box) return;
      if (modal) modal.classList.remove('is-minimized');
      document.body.classList.remove('cinema-pip-active');
      triggerCinemaChromeMask(3200);
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (!fsEl && !box.classList.contains('is-theater-fs')) {
        if (box.requestFullscreen) {
          box.requestFullscreen().then(() => resetCinemaFsIdle()).catch(() => { box.classList.add('is-theater-fs'); resetCinemaFsIdle(); });
        } else if (box.webkitRequestFullscreen) {
          try { box.webkitRequestFullscreen(); resetCinemaFsIdle(); } catch (e) { box.classList.add('is-theater-fs'); resetCinemaFsIdle(); }
        } else {
          box.classList.add('is-theater-fs');
          resetCinemaFsIdle();
        }
      } else {
        clearCinemaFsIdle();
        box.classList.remove('is-theater-fs');
        if (document.exitFullscreen && document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else if (document.webkitExitFullscreen && document.webkitFullscreenElement) {
          try { document.webkitExitFullscreen(); } catch (e) {}
        }
      }
    }

    let cinemaShuffle = false;
    let cinemaMaskTimer = null;

    function triggerCinemaChromeMask(ms = 3200) {
      const wrap = document.querySelector('#cinema-modal .cinema-iframe-wrap');
      if (!wrap) return;
      wrap.classList.add('is-masking');
      if (cinemaMaskTimer) clearTimeout(cinemaMaskTimer);
      cinemaMaskTimer = setTimeout(() => {
        wrap.classList.remove('is-masking');
      }, ms);
    }

    function toggleCinemaShuffle() {
      cinemaShuffle = !cinemaShuffle;
      const btn = document.getElementById('cinema-btn-shuffle');
      if (btn) btn.classList.toggle('is-active', cinemaShuffle);
      showToast(cinemaShuffle ? 'Video Shuffle ON' : 'Video Shuffle OFF');
    }

    function openCinemaModal(idx) {
      if (!currentCinemaList.length) return;
      currentCinemaIdx = ((idx % currentCinemaList.length) + currentCinemaList.length) % currentCinemaList.length;
      const v = currentCinemaList[currentCinemaIdx];
      if (!v) return;
      try { if (audioEl && !audioEl.paused) audioEl.pause(); } catch (e) {}
      const modal = document.getElementById('cinema-modal');
      const kicker = document.getElementById('cinema-modal-kicker');
      const title = document.getElementById('cinema-modal-title');
      const yt = document.getElementById('cinema-yt-link');
      const rng = document.getElementById('cinema-seek');
      const tc = document.getElementById('cinema-timecode');
      const shBtn = document.getElementById('cinema-btn-shuffle');
      if (kicker) kicker.textContent = v.k === 'video' ? 'THE SONG DROP · MUSIC VIDEO' : 'THE SONG DROP · LIVE PERFORMANCE';
      if (title) title.textContent = v.t;
      const miniTitle = document.getElementById('cinema-mini-title');
      if (miniTitle) miniTitle.textContent = v.t;
      if (modal) modal.classList.remove('is-minimized');
      document.body.classList.remove('cinema-pip-active');
      if (yt) yt.href = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
      if (rng) rng.value = '0';
      if (tc) tc.textContent = '0:00 / 0:00';
      if (shBtn) shBtn.classList.toggle('is-active', cinemaShuffle);
      if (modal) modal.classList.remove('is-hidden');
      triggerCinemaChromeMask(3600);
      ensureYouTubeApiLoaded();
      if (cinemaApiReady && window.YT && window.YT.Player) {
        mountCinemaPlayer(v.id);
      } else {
        cinemaPendingId = v.id;
      }
      scheduleLucideIcons();
    }

    function stepCinemaVideo(delta) {
      if (!currentCinemaList.length) return;
      if (cinemaShuffle && currentCinemaList.length > 1) {
        let nextIdx = currentCinemaIdx;
        for (let tries = 0; tries < 6 && nextIdx === currentCinemaIdx; tries++) {
          nextIdx = Math.floor(Math.random() * currentCinemaList.length);
        }
        openCinemaModal(nextIdx);
        return;
      }
      openCinemaModal(currentCinemaIdx + delta);
    }

    function closeCinemaModal() {
      const modal = document.getElementById('cinema-modal');
      const box = document.getElementById('cinema-modal-box');
      cinemaPendingId = null;
      if (cinemaLoadGuardTimer) { clearTimeout(cinemaLoadGuardTimer); cinemaLoadGuardTimer = null; }
      if (cinemaTickTimer) { clearInterval(cinemaTickTimer); cinemaTickTimer = null; }
      try {
        if (cinemaPlayer) {
          if (typeof cinemaPlayer.stopVideo === 'function') cinemaPlayer.stopVideo();
          if (typeof cinemaPlayer.destroy === 'function') cinemaPlayer.destroy();
          cinemaPlayer = null;
        }
      } catch (e) { cinemaPlayer = null; }
      if (box) box.classList.remove('is-theater-fs', 'fs-idle');
      if (modal) modal.classList.remove('is-minimized');
      document.body.classList.remove('cinema-pip-active');
      clearCinemaFsIdle();
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        try { document.webkitExitFullscreen(); } catch (e) {}
      }
      if (modal) modal.classList.add('is-hidden');
    }

    // === BLIND LISTEN (Unmarked Pressing — Leak-Free + Auto-Queue + Clickable Room) ===
    let unmarkedTrack = null;
    let unmarkedRevealed = false;
    let unmarkedTimer = null;

    function isBlindTrackActive() {
      const cur = playingQueue[currentIndex];
      return !!(unmarkedTrack && !unmarkedRevealed && cur && cur.id === unmarkedTrack.id);
    }

    function drawUnmarkedPressing(autoPlay = false) {
      const pool = allTracks.filter(t => isGlobalTrack(t) && t.playlists && t.playlists.some(p => !isHighlightPl(p) && isGlobalRoom(p)));
      if (!pool.length) return;
      unmarkedTrack = pool[Math.floor(Math.random() * pool.length)];
      unmarkedRevealed = false;
      if (unmarkedTimer) { clearInterval(unmarkedTimer); unmarkedTimer = null; }

      const yr = unmarkedTrack.release_year || unmarkedTrack.year || 'Archive';
      const stampEl = document.getElementById('unmarked-stamp');
      const titleEl = document.getElementById('unmarked-title');
      const subEl = document.getElementById('unmarked-sub');
      const artEl = document.getElementById('unmarked-art');
      const revBtn = document.getElementById('unmarked-reveal-btn');
      const drawBtn = document.getElementById('unmarked-draw-btn');
      const playBtn = document.getElementById('unmarked-play-btn');
      const progWrap = document.getElementById('unmarked-progress-wrap');
      const progFill = document.getElementById('unmarked-progress-fill');

      if (stampEl) stampEl.textContent = `UNMARKED PRESSING · ${yr}`;
      if (titleEl) titleEl.textContent = 'Blind Listen';
      if (subEl) { subEl.textContent = 'Title & cover reveal after 30s'; subEl.onclick = null; subEl.classList.remove('cursor-pointer', 'hover:text-amber-300'); }
      if (artEl) { artEl.src = getTrackCover(unmarkedTrack); artEl.style.opacity = '0'; artEl.style.filter = 'blur(12px)'; }
      if (revBtn) revBtn.classList.add('hidden');
      const likeBtn = document.getElementById('unmarked-like-btn');
      if (likeBtn) likeBtn.classList.add('hidden');
      if (drawBtn) drawBtn.classList.add('hidden');
      if (playBtn) playBtn.classList.remove('hidden');
      if (progWrap) progWrap.classList.add('hidden');
      if (progFill) progFill.style.width = '0%';
      if (autoPlay) playUnmarkedPressing();
    }

    function applyBlindPlayerMask(remSecs = 30) {
      const mt = document.getElementById('mini-title');
      const ma = document.getElementById('mini-artist');
      const mc = document.getElementById('mini-cover');
      const ft = document.getElementById('fs-title');
      const fa = document.getElementById('fs-artist');
      const fc = document.getElementById('fs-artwork');
      if (mt) mt.textContent = 'Blind Listen';
      if (ma) ma.textContent = `Revealing in ${remSecs}s…`;
      if (mc) mc.src = '/assets/logo.png?v=5';
      if (ft) ft.textContent = 'Blind Listen';
      if (fa) fa.textContent = `Unmarked Pressing · Revealing in ${remSecs}s…`;
      if (fc) fc.src = '/assets/logo.png?v=5';
      document.title = `▶ Blind Listen (${remSecs}s) • The Song Drop`;
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: 'Blind Listen', artist: 'The Song Drop', album: 'Unmarked Pressing',
            artwork: [{ src: '/assets/icon-512.png?v=5', sizes: '512x512', type: 'image/png' }]
          });
        } catch (e) {}
      }
    }

    function playUnmarkedPressing() {
      if (!unmarkedTrack) drawUnmarkedPressing(false);
      if (!unmarkedTrack) return;
      // Queue 12 vibe-matched tracks from the same room behind it so music never stops in silence!
      const room = (unmarkedTrack.playlists || []).find(p => !isHighlightPl(p) && isGlobalRoom(p));
      const followUp = room
        ? allTracks.filter(t => isGlobalTrack(t) && t.id !== unmarkedTrack.id && t.playlists && t.playlists.includes(room)).sort(() => Math.random() - 0.5).slice(0, 12)
        : allTracks.filter(t => isGlobalTrack(t) && t.id !== unmarkedTrack.id).sort(() => Math.random() - 0.5).slice(0, 12);

      playingQueue = [unmarkedTrack, ...followUp];
      originalQueue = [...playingQueue];
      currentIndex = 0;
      loadTrack(unmarkedTrack);
      audioEl.play().catch(() => {});
      if (!unmarkedRevealed) applyBlindPlayerMask(30);

      const revBtn = document.getElementById('unmarked-reveal-btn');
      const playBtn = document.getElementById('unmarked-play-btn');
      const progWrap = document.getElementById('unmarked-progress-wrap');
      const progFill = document.getElementById('unmarked-progress-fill');
      const subEl = document.getElementById('unmarked-sub');
      if (revBtn && !unmarkedRevealed) revBtn.classList.remove('hidden');
      if (playBtn && !unmarkedRevealed) playBtn.classList.add('hidden');
      if (progWrap && !unmarkedRevealed) progWrap.classList.remove('hidden');
      if (subEl && !unmarkedRevealed) subEl.textContent = 'Spinning blind… revealing in 30s';

      let lastRemShown = -1;
      const artEl = document.getElementById('unmarked-art');
      if (unmarkedTimer) clearInterval(unmarkedTimer);
      unmarkedTimer = setInterval(() => {
        if (!isBlindTrackActive()) { clearInterval(unmarkedTimer); unmarkedTimer = null; return; }
        const elapsed = Math.min(30, audioEl.currentTime || 0);
        const rem = Math.max(0, 30 - Math.floor(elapsed));
        const pct = Math.min(100, (elapsed / 30) * 100);
        if (progFill) progFill.style.width = `${pct}%`;
        // Progressive darkroom blur-reveal as the 30s pressing develops
        if (artEl && !unmarkedRevealed) {
          const blurPx = Math.max(3, 18 - (elapsed / 30) * 15).toFixed(1);
          const op = Math.min(0.88, 0.22 + (elapsed / 30) * 0.66).toFixed(2);
          artEl.style.filter = `blur(${blurPx}px)`;
          artEl.style.opacity = op;
        }
        if (rem !== lastRemShown) {
          lastRemShown = rem;
          if (subEl) subEl.textContent = `Spinning blind… revealing in ${rem}s`;
          applyBlindPlayerMask(rem);
        }
        if (elapsed >= 30) revealUnmarkedPressing();
      }, 500);
    }

    function revealUnmarkedPressing() {
      if (!unmarkedTrack) return;
      unmarkedRevealed = true;
      if (unmarkedTimer) { clearInterval(unmarkedTimer); unmarkedTimer = null; }
      const titleEl = document.getElementById('unmarked-title');
      const subEl = document.getElementById('unmarked-sub');
      const artEl = document.getElementById('unmarked-art');
      const revBtn = document.getElementById('unmarked-reveal-btn');
      const drawBtn = document.getElementById('unmarked-draw-btn');
      const playBtn = document.getElementById('unmarked-play-btn');
      const progWrap = document.getElementById('unmarked-progress-wrap');
      const room = (unmarkedTrack.playlists || []).find(p => !isHighlightPl(p) && isGlobalRoom(p)) || '';
      if (titleEl) titleEl.textContent = unmarkedTrack.title;
      if (tasteProfile) { tasteProfile.blindReveals = (tasteProfile.blindReveals || 0) + 1; saveTasteProfile(); }
      if (subEl) {
        subEl.textContent = room ? `${unmarkedTrack.artist} · Enter ${room} →` : unmarkedTrack.artist;
        if (room) {
          subEl.classList.add('cursor-pointer', 'hover:text-amber-300');
          subEl.onclick = () => navigateTo('playlist', safeEnc(room));
        }
      }
      if (artEl) { artEl.style.opacity = '1'; artEl.style.filter = 'blur(0px)'; }
      const blindCard = document.getElementById('unmarked-pressing-card');
      if (blindCard) {
        blindCard.classList.add('is-revealed');
        setTimeout(() => blindCard.classList.remove('is-revealed'), 2200);
      }
      const blindSleeve = document.querySelector('#unmarked-pressing-card .unmarked-sleeve');
      if (blindSleeve) blindSleeve.classList.remove('is-spinning');
      if (revBtn) revBtn.classList.add('hidden');
      if (playBtn) playBtn.classList.add('hidden');
      const likeBtn = document.getElementById('unmarked-like-btn');
      const likeIcon = document.getElementById('unmarked-like-icon');
      if (likeBtn) likeBtn.classList.remove('hidden');
      if (likeIcon && unmarkedTrack) {
        const isFav = Array.isArray(favorites) && favorites.includes(unmarkedTrack.id);
        likeIcon.classList.toggle('fill-current', !!isFav);
        likeIcon.classList.toggle('text-rose-400', !!isFav);
      }
      if (drawBtn) drawBtn.classList.remove('hidden');
      if (progWrap) progWrap.classList.add('hidden');
      const cur = playingQueue[currentIndex];
      if (cur && cur.id === unmarkedTrack.id) {
        const cov = getTrackCover(unmarkedTrack);
        const mt = document.getElementById('mini-title');
        const ma = document.getElementById('mini-artist');
        const mc = document.getElementById('mini-cover');
        const ft = document.getElementById('fs-title');
        const fa = document.getElementById('fs-artist');
        const fc = document.getElementById('fs-artwork');
        if (mt) mt.textContent = unmarkedTrack.title;
        if (ma) ma.textContent = unmarkedTrack.artist;
        if (mc) mc.src = cov;
        if (ft) ft.textContent = unmarkedTrack.title;
        if (fa) fa.textContent = unmarkedTrack.artist;
        if (fc) fc.src = cov;
        updateMediaSession(unmarkedTrack);
      }
    }

    function likeUnmarkedPressing(e) {
      if (!unmarkedTrack) return;
      if (typeof toggleFavorite === 'function') {
        toggleFavorite(e, unmarkedTrack.id);
      }
      const isFav = Array.isArray(favorites) && favorites.includes(unmarkedTrack.id);
      const likeIcon = document.getElementById('unmarked-like-icon');
      if (likeIcon) {
        likeIcon.classList.toggle('fill-current', isFav);
        likeIcon.classList.toggle('text-rose-400', isFav);
      }
    }

