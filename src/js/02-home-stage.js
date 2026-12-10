    // =========================================================================
    // STAGE 2 FINAL ENGINE: SMART NON-REPETITIVE ROTATION, GLOBAL HOME, BLIND LISTEN, VAULT ATLAS
    // =========================================================================
    let activeHomeContext = 'auto';
    let currentVaultSubtab = 'collections';
    let activeVaultRoomFilter = 'all';
    let cachedStageFreshTracks = [];
    let _lastRenderedHomeStageKey = '';

    function isPersianPlaylistName(name) {
      return typeof name === 'string' && (name.startsWith('Persian ') || name === 'Made in Iran');
    }
    function isPersianTrack(t) {
      return !!(t && t.playlists && t.playlists.some(isPersianPlaylistName));
    }
    function isGlobalTrack(t) {
      return isTrackVisible(t) && !isPersianTrack(t);
    }
    function isGlobalRoom(name) {
      return !isPersianPlaylistName(name);
    }

    function renderHomeQuickGrid() {
      const sectionEl = document.getElementById('home-jump-back-section');
      const container = document.getElementById('home-quick-grid');
      if (!container || !sectionEl) return;

      const allPls = visiblePlaylists(Object.keys(plConfig));
      let recents = [];
      try {
        recents = JSON.parse(localStorage.getItem('poabm_recent_playlists') || '[]');
      } catch (e) {}

      // Include user's own recently played rooms (including Persian rooms they chose to visit)
      const selected = recents.filter(p => allPls.includes(p));

      // First-time user with no listening history: hide Jump Back In completely
      if (!selected.length) {
        sectionEl.classList.add('hidden');
        return;
      }

      sectionEl.classList.remove('hidden');

      const items = selected.slice(0, 4);
      const n = items.length;

      if (n === 1) {
        container.className = 'grid grid-cols-1 sm:grid-cols-2 max-w-md sm:max-w-none gap-2 sm:gap-2.5';
      } else if (n === 2) {
        container.className = 'grid grid-cols-2 gap-2 sm:gap-2.5';
      } else if (n === 3) {
        container.className = 'flex gap-2 overflow-x-auto pb-1 hide-scrollbar fade-edges-x pr-4 sm:grid sm:grid-cols-3 sm:gap-2.5 sm:overflow-visible sm:pb-0 sm:pr-0';
      } else if (n === 4) {
        container.className = 'grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5';
      } else {
        container.className = 'grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-2.5';
      }

      const cardWidthCls = n === 3 ? 'w-[48%] min-w-[164px] flex-shrink-0 sm:w-auto sm:min-w-0' : '';

      container.innerHTML = items.map(pl => {
        const cover = getPlaylistCover(pl);
        const count = catalog.playlists[pl] || 0;
        return `
          <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" class="${cardWidthCls} group relative flex items-center justify-between gap-2 p-1.5 sm:p-2 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 hover:border-white/20 transition-all cursor-pointer shadow-sm overflow-hidden">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <img loading="lazy" width="48" height="48" src="${cover}" decoding="async" class="w-11 h-11 sm:w-12 sm:h-12 rounded-xl object-cover bg-brand-700 flex-shrink-0 shadow-md group-hover:scale-105 transition-transform">
              <div class="min-w-0 flex-1">
                <h4 class="text-[11px] sm:text-xs font-bold text-white group-hover:text-amber-300 transition-colors line-clamp-2 leading-snug">${escHtml(pl)}</h4>
                <p class="text-[10px] text-brand-muted truncate mt-0.5">${formatTrackCount(count)}</p>
              </div>
            </div>
            <button onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" class="jump-play-btn icon-hit-expand w-8 h-8 rounded-full flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 group-hover:scale-105 active:scale-95 transition-all mr-0.5 flex-shrink-0" title="Play ${escHtml(pl)}">
              <i data-lucide="play" class="w-3.5 h-3.5 fill-current ml-0.5"></i>
            </button>
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    function getLocalTimeSlot() {
      const h = new Date().getHours();
      if (h >= 5 && h < 12) return {
        key: 'morning', eyebrow: 'Morning Spin', title: 'Morning Vinyl',
        sub: 'Warm light and easy rhythms to ease into the day.',
        rooms: ['City Pop', 'Jupiter Jazz', 'Sunlit Sirens', 'Heartstrings', 'Chansons', 'Organic Electronica', 'One-Take & Studio Sessions', 'Bedroom Reverie', 'Indie Euphoria', 'Quietude', 'Avant-Latino', 'Reimagined']
      };
      if (h >= 12 && h < 17) return {
        key: 'afternoon', eyebrow: 'Afternoon Flow', title: 'Afternoon Session',
        sub: 'Crisp grooves, indie guitar lines, and effortless momentum.',
        rooms: ['Kinetic Indie', 'Albion & Britrock', 'Velvet Soul & R&B', 'Parisian Touch', 'Trip The Light Fantastic', 'Classic Rock & Roots', 'Concrete & Cadence', 'Punk & 90s Alt', 'Avant-Latino', 'Neon & New Wave', 'Astral & Psychedelic', 'One-Take & Studio Sessions']
      };
      if (h >= 17 && h < 20) return {
        key: 'golden', eyebrow: 'Golden Hour', title: 'Golden Hour Spin',
        sub: 'Warm analog shimmer as the light drops across the city.',
        rooms: ['City Pop', 'Jupiter Jazz', 'Sunlit Sirens', 'Chansons', 'Haze & Shoegaze', 'Velvet Soul & R&B', 'Parisian Touch', 'Indie Euphoria', 'Duets & Broken Hearts', 'Bedroom Reverie', 'Strange Frequencies', 'Reimagined']
      };
      if (h >= 20 && h < 23) return {
        key: 'evening', eyebrow: 'Evening Session', title: 'After Dusk',
        sub: 'Velvet grooves, smoky jazz noir, and rich late-evening cuts.',
        rooms: ['Velvet Soul & R&B', 'Rain & Cigarettes', 'Jupiter Jazz', 'Afterhours 2AM', 'Shadowplay', 'Poetic & Nocturnal Rap', 'Dark Americana', 'Velvet Dancefloor', 'Midnight Chrome', 'Duets & Broken Hearts', 'Concrete & Cadence', 'Grand Odysseys']
      };
      return {
        key: 'latenight', eyebrow: 'Late Night Session', title: 'Midnight Sanctuary',
        sub: 'Low lamplight, quiet solitude, and deep nocturnal cuts.',
        rooms: ['Rain & Cigarettes', '3AM Piano & Rain', 'Tears of Solitude', 'Subterranean 3AM', 'Afterhours 2AM', 'Melancholic Muses', 'Dark Americana', 'Shadowplay', 'Bedroom Reverie', 'Haze & Shoegaze', 'Poetic & Nocturnal Rap', 'Quietude']
      };
    }

    const HOME_CONTEXTS = {
      focus: {
        eyebrow: 'Deep Focus', title: 'Deep Code & Focus',
        sub: 'Low-distraction textural rooms for steady flow and deep work.',
        rooms: ['Quietude', '3AM Piano & Rain', 'Organic Electronica', 'Cinema & Scores', 'Haze & Shoegaze', 'Astral & Psychedelic', 'Bedroom Reverie']
      },
      coffee: {
        eyebrow: 'Coffee & Calm', title: 'Analog Café',
        sub: 'Warm acoustics, French chansons, and unhurried afternoon vinyl.',
        rooms: ['Parisian Touch', 'Chansons', 'Sunlit Sirens', 'Heartstrings', 'One-Take & Studio Sessions', 'Reimagined', 'Duets & Broken Hearts']
      },
      drive: {
        eyebrow: 'Night Drive', title: 'Open Road & Neon',
        sub: 'Nocturnal neon, rain on glass, and late-night highway momentum.',
        rooms: ['Midnight Chrome', 'Afterhours 2AM', 'Subterranean 3AM', 'Shadowplay', 'Neon & New Wave', 'Rain & Cigarettes']
      },
      groove: {
        eyebrow: 'Groove & Dance', title: 'Kinetic Pulse',
        sub: 'Club warmth, Tokyo boogie, disco basslines, and upbeat motion.',
        rooms: ['Velvet Dancefloor', 'Warehouse 90s', 'City Pop', 'Avant-Latino', 'Indie Euphoria', 'Kinetic Indie']
      },
      jazz: {
        eyebrow: 'Jazz & Soul', title: 'Velvet & Brass',
        sub: 'Smoky late-night jazz, neo-soul, poetic cadence, and intimate vocals.',
        rooms: ['Jupiter Jazz', 'Velvet Soul & R&B', 'Concrete & Cadence', 'Poetic & Nocturnal Rap', 'Dark Americana', 'Melancholic Muses', 'Tears of Solitude']
      },
      guitar: {
        eyebrow: 'Guitar & Riff', title: 'Amplified & Raw',
        sub: 'Classic rock, desert fuzz, Britrock, post-punk, and long-form epics.',
        rooms: ['Classic Rock & Roots', 'Albion & Britrock', 'Desert Fuzz', 'Punk & 90s Alt', 'Obsidian Mass', 'The Prog Odyssey', 'Grand Odysseys', 'Trip The Light Fantastic']
      }
    };

    const ROOM_GENRE_TAGS = {
      'Melancholic Muses': ['Chamber Pop', 'Dream Pop'],
      'Concrete & Cadence': ['Hip-Hop', 'Boom Bap'],
      'Tears of Solitude': ['Slowcore', 'Sadcore'],
      'Kinetic Indie': ['Indie Rock', 'Garage'],
      'The Prog Odyssey': ['Prog Rock', 'Art Rock'],
      'Heartstrings': ['Indie Folk', 'Acoustic'],
      'Grand Odysseys': ['Long-Form', 'Post-Rock'],
      'Quietude': ['Ambient', 'Instrumental'],
      'Obsidian Mass': ['Doom Metal', 'Heavy'],
      'Bedroom Reverie': ['Lo-Fi Indie', 'Dream Pop'],
      'Velvet Soul & R&B': ['Neo-Soul', 'R&B'],
      'Trip The Light Fantastic': ['Nu-Disco', 'Indie Dance'],
      'Albion & Britrock': ['Britpop', 'UK Indie'],
      'Sunlit Sirens': ['Art Pop', 'Indie Pop'],
      'Classic Rock & Roots': ['Classic Rock', 'Blues'],
      'Poetic & Nocturnal Rap': ['Alt Rap', 'Jazz Rap'],
      '3AM Piano & Rain': ['Piano', 'Ambient'],
      'Punk & 90s Alt': ['Grunge', '90s Alt'],
      'Indie Euphoria': ['Synth-Pop', 'Indie'],
      'Cinema & Scores': ['Film Score', 'Cinematic'],
      'Astral & Psychedelic': ['Psych Rock', 'Space'],
      'Shadowplay': ['Post-Punk', 'Darkwave'],
      'Dark Americana': ['Alt-Country', 'Folk Noir'],
      'Reimagined': ['Covers', 'Reimagined'],
      'Parisian Touch': ['French Touch', 'Nu-Disco'],
      'Haze & Shoegaze': ['Shoegaze', 'Dream Pop'],
      'Velvet Dancefloor': ['Nu-Disco', 'House'],
      'Neon & New Wave': ['New Wave', 'Synthwave'],
      'Strange Frequencies': ['Experimental', 'Art Pop'],
      'Jupiter Jazz': ['Jazz Noir', 'Nu-Jazz'],
      'Duets & Broken Hearts': ['Duets', 'Ballads'],
      'Afterhours 2AM': ['Deep House', 'Nocturnal'],
      'Subterranean 3AM': ['Minimal', 'Electronic'],
      'Chansons': ['French Pop', 'Chanson'],
      'One-Take & Studio Sessions': ['Live Session', 'Unplugged'],
      'Avant-Latino': ['Alt-Latin', 'Bolero'],
      'Organic Electronica': ['Electronica', 'IDM'],
      'Desert Fuzz': ['Stoner Rock', 'Fuzz'],
      'Rain & Cigarettes': ['Nocturnal', 'Melancholy'],
      'Midnight Chrome': ['Synthwave', 'Night Drive'],
      'City Pop': ['80s Tokyo', 'Boogie'],
      'Warehouse 90s': ['90s Rave', 'Breakbeat']
    };

    function getActiveContextSpec() {
      if (activeHomeContext === 'auto') return getLocalTimeSlot();
      return HOME_CONTEXTS[activeHomeContext] || getLocalTimeSlot();
    }

    function setHomeStageContext(ctx, btnEl) {
      activeHomeContext = ctx || 'auto';
      document.querySelectorAll('#home-stage-switcher .stage-pill').forEach(b => {
        const isAct = b.dataset.ctx === activeHomeContext;
        b.classList.toggle('active', isAct);
        b.setAttribute('aria-selected', isAct ? 'true' : 'false');
      });
      renderHomeStage();
    }

    function renderHomeStage() {
      const spec = getActiveContextSpec();
      const eyeEl = document.getElementById('home-hero-eyebrow');
      const titEl = document.getElementById('home-hero-title');
      const subEl = document.getElementById('home-stream-sub');
      const switcherEl = document.getElementById('home-stage-switcher');
      const roomsWrap = document.getElementById('home-stage-rooms-wrap');
      const roomsTitle = document.getElementById('home-stage-rooms-title');
      const roomsGrid = document.getElementById('home-stage-rooms');

      if (eyeEl) eyeEl.textContent = spec.eyebrow;
      if (titEl) titEl.textContent = spec.title;
      if (subEl) subEl.textContent = spec.sub;
      if (switcherEl && !switcherEl.dataset.dragBound) {
        switcherEl.dataset.dragBound = '1';
        enableHorizontalDragScroll(switcherEl);
      }

      if (roomsWrap) roomsWrap.classList.remove('hidden');
      if (roomsTitle) roomsTitle.textContent = activeHomeContext === 'auto' ? 'Curated for Right Now' : `${spec.eyebrow} Rooms`;
      const rooms = visiblePlaylists(spec.rooms || []).filter(p => (catalog.playlists[p] || 0) > 0);
      const stageKey = `${activeHomeContext}:${spec.key || spec.eyebrow}:${rooms.join('|')}`;
      if (roomsGrid && _lastRenderedHomeStageKey !== stageKey) {
        _lastRenderedHomeStageKey = stageKey;
        roomsGrid.innerHTML = rooms.map((pl, idx) => {
          const cover = getPlaylistCoverThumb(pl);
          const fullCover = getPlaylistCover(pl);
          const count = catalog.playlists[pl] || 0;
          const imgPriority = idx < 3 ? 'fetchpriority="high"' : 'loading="lazy"';
          return `
            <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" aria-label="${escHtml(pl)} (${count} tracks)" class="stage-room-card group">
              <div class="room-art-wrap">
                <img ${imgPriority} decoding="async" width="400" height="400" src="${cover}" onerror="if(!this.dataset.triedJpg){this.dataset.triedJpg='1';this.src='${fullCover}';return;}handleCoverFallback(this, '${safeEnc(pl)}')" alt="${escHtml(pl)}">
                <button type="button" onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" aria-label="Play ${escHtml(pl)}" style="--card-accent:${getPlaylistAccent(pl)}" class="card-hover-play">
                  <i data-lucide="play" class="w-5 h-5 fill-current ml-0.5" aria-hidden="true"></i>
                </button>
              </div>
              ${getRoomCaptionHtml(pl, count, 3)}
            </div>
          `;
        }).join('');
        if (!roomsGrid.dataset.dragBound) {
          roomsGrid.dataset.dragBound = '1';
          enableHorizontalDragScroll(roomsGrid);
        }
        resetRailScroll(roomsGrid, true);
      }
      syncHomePlayStates();
      scheduleLucideIcons();
    }

    function sampleRandomTracks(pool, count) {
      if (!pool || pool.length <= count) return shuffleArray([...(pool || [])]);
      // Partial Fisher-Yates O(count) sampling — zero O(n log n) sort blocking on click (INP-optimal)
      const copy = [...pool];
      const n = copy.length;
      const limit = Math.min(count, n);
      for (let i = 0; i < limit; i++) {
        const j = i + Math.floor(Math.random() * (n - i));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy.slice(0, limit);
    }

    async function playActiveStageContext() {
      const spec = getActiveContextSpec();
      if (typeof playingSourceLabel !== 'undefined' && playingSourceLabel === spec.title && playingQueue.length > 0) {
        togglePlay();
        return;
      }
      if (!catalogFullReady && catalogFullPromise) await ensureFullCatalogReady();
      const targetRooms = new Set(spec.rooms || []);
      const roomPool = allTracks.filter(t => isGlobalTrack(t) && t.playlists && t.playlists.some(p => targetRooms.has(p)));
      const globalPool = allTracks.filter(isGlobalTrack);
      let queue = [];
      if (activeHomeContext === 'auto' && roomPool.length >= 10) {
        const primary = sampleRandomTracks(roomPool, 42);
        const primaryIds = new Set(primary.map(t => t.id));
        const wild = sampleRandomTracks(globalPool.filter(t => !primaryIds.has(t.id)), 18);
        queue = shuffleArray([...primary, ...wild]);
      } else {
        queue = sampleRandomTracks(roomPool.length ? roomPool : globalPool, 60);
      }
      if (!queue.length) return;
      if (typeof playingSourceLabel !== 'undefined') playingSourceLabel = spec.title;
      if (typeof playingSourcePlaylist !== 'undefined') playingSourcePlaylist = '';
      playingQueue = queue;
      originalQueue = [...queue];
      currentIndex = 0;
      loadTrack(playingQueue[0]);
      audioEl.play().catch(() => {});
      syncHomePlayStates();
      showToast(`Playing ${spec.title}`);
    }

    // === THE DAILY PRESSING (Deterministic 1-Track-Per-Day Collector Ritual) ===
    let dailyPressingTrack = null;
    let dailyStampTimer = null;

    function getTodayStampKey() {
      const d = new Date();
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }

    function getDailyStamps() {
      try { return JSON.parse(localStorage.getItem('poabm_daily_stamps') || '[]'); } catch (e) { return []; }
    }

    function isTodayDailyStamped() {
      return getDailyStamps().includes(getTodayStampKey());
    }

    function markTodayDailyStamped() {
      const key = getTodayStampKey();
      const stamps = getDailyStamps();
      if (!stamps.includes(key)) {
        stamps.push(key);
        try { localStorage.setItem('poabm_daily_stamps', JSON.stringify(stamps.slice(-365))); } catch (e) {}
        if (typeof tasteProfile !== 'undefined' && tasteProfile) {
          tasteProfile.dailyStamps = (tasteProfile.dailyStamps || 0) + 1;
          saveTasteProfile();
        }
        haptic('success');
        showToast('Daily Pressing stamped to your Passport!');
      }
      renderDailyPressing();
    }

    function getDailyPressingTrack() {
      const now = new Date();
      const start = Date.UTC(now.getUTCFullYear(), 0, 0);
      const doy = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / 86400000);
      const dailyIds = (catalog && Array.isArray(catalog.daily_ids)) ? catalog.daily_ids : [];
      if (dailyIds.length > 0) {
        const targetId = dailyIds[doy % dailyIds.length];
        const found = allTracks.find(t => t.id === targetId && isTrackVisible(t));
        if (found) return { track: found, issue: doy };
      }
      const fallbackPool = allTracks.filter(isGlobalTrack);
      if (!fallbackPool.length) return null;
      return { track: fallbackPool[doy % fallbackPool.length], issue: doy };
    }

    function renderDailyPressing() {
      const sec = document.getElementById('home-daily-section');
      if (!sec) return;
      const pick = getDailyPressingTrack();
      if (!pick || !pick.track) { sec.classList.add('hidden'); return; }

      dailyPressingTrack = pick.track;
      sec.classList.remove('hidden');

      const artEl = document.getElementById('daily-art');
      const issueEl = document.getElementById('daily-issue-label');
      const stampEl = document.getElementById('daily-stamp-pill');
      const titleEl = document.getElementById('daily-title');
      const artistBtn = document.getElementById('daily-artist-btn');
      const artistNameEl = document.getElementById('daily-artist-name');
      const creditsEl = document.getElementById('daily-credits-grid');
      const likeIcon = document.getElementById('daily-like-icon');

      const room = (dailyPressingTrack.playlists || []).find(p => !isHighlightPl(p) && isGlobalRoom(p)) || '';
      const eraPl = (dailyPressingTrack.playlists || []).find(isHighlightPl) || '';
      const yrNum = parseInt(dailyPressingTrack.year, 10);
      const resolvedEra = eraPl || (!isNaN(yrNum) ? (yrNum < 1990 ? 'Classics' : yrNum < 2000 ? '90s' : yrNum < 2010 ? '2000s' : String(yrNum)) : '');
      const yrLabel = dailyPressingTrack.year ? String(dailyPressingTrack.year) : resolvedEra;
      const genre = (dailyPressingTrack.genres || [])[0] || '';
      const primaryArtist = String(dailyPressingTrack.artist || '').split(/[;,]/)[0].trim();
      const stamped = isTodayDailyStamped();

      if (artEl) artEl.src = getTrackCover(dailyPressingTrack);
      if (issueEl) issueEl.textContent = `NO. ${String(pick.issue).padStart(3, '0')}`;
      if (stampEl) {
        stampEl.textContent = stamped ? '✓ Stamped' : 'Stamp';
        stampEl.classList.toggle('is-stamped', stamped);
      }
      if (titleEl) titleEl.textContent = dailyPressingTrack.title;
      if (artistNameEl) artistNameEl.textContent = dailyPressingTrack.artist || primaryArtist;
      if (artistBtn && primaryArtist) {
        artistBtn.onclick = (ev) => { ev.stopPropagation(); navigateTo('artist', safeEnc(primaryArtist)); };
      }
      if (creditsEl) {
        const cells = [];
        if (room) {
          cells.push(`
            <button type="button" onclick="event.stopPropagation(); navigateTo('playlist', '${safeEnc(room)}')" class="daily-credit-cell is-room" title="Open ${escHtml(room)}">
              <span class="daily-credit-kicker">ROOM</span>
              <span class="daily-credit-val"><span class="truncate">${escHtml(room)}</span><span class="daily-credit-arrow" aria-hidden="true">↗</span></span>
            </button>
          `);
        }
        if (resolvedEra) {
          cells.push(`
            <button type="button" onclick="event.stopPropagation(); navigateTo('playlist', '${safeEnc(resolvedEra)}')" class="daily-credit-cell" title="Open ${escHtml(resolvedEra)} era">
              <span class="daily-credit-kicker">YEAR</span>
              <span class="daily-credit-val"><span>${escHtml(yrLabel)}</span><span class="daily-credit-arrow" aria-hidden="true">↗</span></span>
            </button>
          `);
        }
        if (genre) {
          cells.push(`
            <button type="button" onclick="event.stopPropagation(); navigateTo('genre', '${safeEnc(genre)}')" class="daily-credit-cell" title="Explore ${escHtml(genre)}">
              <span class="daily-credit-kicker">GENRE</span>
              <span class="daily-credit-val"><span class="truncate">${escHtml(genre)}</span><span class="daily-credit-arrow" aria-hidden="true">↗</span></span>
            </button>
          `);
        }
        creditsEl.innerHTML = cells.join('');
      }
      if (likeIcon) {
        const isFav = Array.isArray(favorites) && favorites.includes(dailyPressingTrack.id);
        likeIcon.classList.toggle('fill-current', isFav);
        likeIcon.classList.toggle('text-rose-400', isFav);
      }
      syncHomePlayStates();
      scheduleLucideIcons();
    }

    let dailyListenedSec = 0;

    async function playDailyPressing() {
      if (!dailyPressingTrack) renderDailyPressing();
      if (!dailyPressingTrack) return;
      const cur = playingQueue[currentIndex];
      if (cur && cur.id === dailyPressingTrack.id) {
        togglePlay();
        return;
      }
      haptic('medium');
      dailyListenedSec = 0;
      const room = (dailyPressingTrack.playlists || []).find(p => !isHighlightPl(p) && isGlobalRoom(p));
      let followUp = [];
      if (catalogFullReady && room) {
        followUp = allTracks.filter(t => isGlobalTrack(t) && t.id !== dailyPressingTrack.id && t.playlists && t.playlists.includes(room)).sort(() => Math.random() - 0.5).slice(0, 14);
      } else {
        followUp = allTracks.filter(t => isGlobalTrack(t) && t.id !== dailyPressingTrack.id).slice(0, 14);
      }
      playingSourceLabel = 'The Daily Pressing';
      playingSourcePlaylist = room || '';
      playingQueue = [dailyPressingTrack, ...followUp];
      originalQueue = [...playingQueue];
      currentIndex = 0;
      loadTrack(dailyPressingTrack);
      audioEl.play().catch(() => {});
      startDailyStampTracker();
      syncHomePlayStates();
    }

    function startDailyStampTracker() {
      if (dailyStampTimer) { clearInterval(dailyStampTimer); dailyStampTimer = null; }
      const bar = document.getElementById('daily-progress-bar');
      const fill = document.getElementById('daily-progress-fill');
      if (isTodayDailyStamped()) {
        if (bar) bar.classList.add('hidden');
        return;
      }
      if (bar) bar.classList.remove('hidden');
      dailyStampTimer = setInterval(() => {
        const cur = playingQueue[currentIndex];
        if (!dailyPressingTrack || !cur || cur.id !== dailyPressingTrack.id) {
          clearInterval(dailyStampTimer);
          dailyStampTimer = null;
          if (bar) bar.classList.add('hidden');
          return;
        }
        const dur = (audioEl.duration && isFinite(audioEl.duration) && audioEl.duration > 10)
          ? audioEl.duration
          : (dailyPressingTrack.duration || 180);
        if (!audioEl.paused && !audioEl.ended) dailyListenedSec += 0.5;
        const pos = Math.min(dur, audioEl.currentTime || 0);
        const pct = Math.min(100, (pos / dur) * 100);
        if (fill) fill.style.width = `${pct.toFixed(1)}%`;
        // Stamp only when listened through the full track (reached >= 94% with >= 75% actual playback time)
        if ((pos >= Math.max(dur - 4, dur * 0.94) || audioEl.ended) && dailyListenedSec >= dur * 0.75) {
          clearInterval(dailyStampTimer);
          dailyStampTimer = null;
          if (bar) bar.classList.add('hidden');
          markTodayDailyStamped();
        }
      }, 500);
    }

    function likeDailyPressing(e) {
      if (e) e.stopPropagation();
      if (!dailyPressingTrack) return;
      toggleFavoriteById(e, dailyPressingTrack.id);
      renderDailyPressing();
    }

    function getCachedFreshSortedPool() {
      if (_cachedFreshSortedPool && _cachedFreshSortedPool.length) return _cachedFreshSortedPool;
      _cachedFreshSortedPool = allTracks
        .filter(isGlobalTrack)
        .sort((a, b) => (parseInt(String(b.message_id || '0').replace(/\D/g, ''), 10) || 0) - (parseInt(String(a.message_id || '0').replace(/\D/g, ''), 10) || 0))
        .slice(0, 32);
      return _cachedFreshSortedPool;
    }

    function syncHomeFreshActiveState() {
      const curT = playingQueue[currentIndex];
      const curId = curT ? curT.id : null;
      document.querySelectorAll('#home-latest-tracks .fresh-row-card').forEach(row => {
        const active = Boolean(curId && row.dataset.tid === curId);
        row.classList.toggle('is-active', active);
        const titleEl = row.querySelector('.fresh-title-text');
        if (titleEl) {
          titleEl.classList.toggle('text-amber-300', active);
          titleEl.classList.toggle('text-white', !active);
        }
      });
    }

    function syncHomePlayStates() {
      // 1. Hero Play/Pause sync
      const spec = getActiveContextSpec();
      const heroPlaying = Boolean(isPlaying && typeof playingSourceLabel !== 'undefined' && playingSourceLabel === spec.title);
      const heroBtn = document.getElementById('home-hero-play-btn');
      const heroIcon = document.getElementById('home-hero-play-icon');
      if (heroBtn) heroBtn.classList.toggle('is-playing', heroPlaying);
      if (heroIcon) {
        heroIcon.setAttribute('data-lucide', heroPlaying ? 'pause' : 'play');
        heroIcon.classList.toggle('ml-0.5', !heroPlaying);
      }

      // 2. Daily Pressing Play/Pause sync
      const cur = playingQueue[currentIndex];
      const dailyActive = Boolean(dailyPressingTrack && cur && cur.id === dailyPressingTrack.id && isPlaying);
      const dailyBtn = document.getElementById('daily-play-btn');
      const dailyIcon = document.getElementById('daily-play-icon');
      if (dailyBtn) dailyBtn.classList.toggle('is-playing', dailyActive);
      if (dailyIcon) {
        dailyIcon.setAttribute('data-lucide', dailyActive ? 'pause' : 'play');
        dailyIcon.classList.toggle('ml-0.5', !dailyActive);
      }

      // 3. Blind Listen vinyl spin sync
      const blindSleeve = document.querySelector('#unmarked-pressing-card .unmarked-sleeve');
      if (blindSleeve) blindSleeve.classList.toggle('is-spinning', Boolean(isPlaying && isBlindTrackActive()));

      // 4. Fresh Drops active highlight without rebuilding DOM
      syncHomeFreshActiveState();
    }

    function renderStageFreshDrops(forceReshuffle = false) {
      const container = document.getElementById('home-latest-tracks');
      if (!container) return;
      const sorted = getCachedFreshSortedPool();
      // Guarantee artist diversity in the visible 4 cards (max 1 track per primary artist)
      const diverse = [];
      const seenArtists = new Set();
      for (const t of sorted) {
        const aKey = String(t.artist || '').split(/[;,]/)[0].trim().toLowerCase();
        if (aKey && seenArtists.has(aKey)) continue;
        if (aKey) seenArtists.add(aKey);
        diverse.push(t);
        if (diverse.length >= 4) break;
      }
      cachedStageFreshTracks = diverse.length ? diverse : sorted.slice(0, 4);
      const curT = playingQueue[currentIndex];
      container.innerHTML = cachedStageFreshTracks.map(t => {
        const cov = getTrackCover(t);
        const isCur = curT && curT.id === t.id;
        const isFav = Array.isArray(favorites) && favorites.includes(t.id);
        const room = (t.playlists || []).find(p => !isHighlightPl(p) && isGlobalRoom(p)) || (t.year || '');
        return `
          <div data-tid="${escHtml(t.id)}" onclick="playHomeFreshTrack('${safeEnc(t.id)}')" class="fresh-row-card ${isCur ? 'is-active' : ''} group">
            <div class="relative w-11 h-11 rounded-xl overflow-hidden bg-brand-800 flex-shrink-0 border border-white/10">
              <img loading="lazy" width="44" height="44" decoding="async" src="${cov}" alt="${escHtml(t.title)}" class="w-full h-full object-cover">
            </div>
            <div class="min-w-0 flex-1">
              <div class="fresh-title-text text-xs sm:text-[13px] font-bold ${isCur ? 'text-amber-300' : 'text-white'} group-hover:text-amber-300 truncate transition-colors">${escHtml(t.title)}</div>
              <div class="text-[11px] text-slate-400 truncate mt-0.5">${escHtml(t.artist)}${room ? ` · ${escHtml(room)}` : ''}</div>
            </div>
            <span class="room-count-num hidden sm:inline">${escHtml(t.duration_formatted || '')}</span>
            <button type="button" onclick="event.stopPropagation(); toggleFavoriteById(event, '${escHtml(t.id)}'); this.querySelector('i').classList.toggle('fill-current'); this.querySelector('i').classList.toggle('text-rose-400');" aria-label="Like ${escHtml(t.title)}" class="icon-hit-expand p-1.5 rounded-full text-slate-400 hover:text-rose-400 transition-colors flex-shrink-0">
              <i data-lucide="heart" class="w-3.5 h-3.5 ${isFav ? 'fill-current text-rose-400' : ''}" aria-hidden="true"></i>
            </button>
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    function playHomeFreshTrack(encodedId) {
      const tid = decodeURIComponent(encodedId);
      const pool = getCachedFreshSortedPool();
      if (!pool.length) return;
      const idx = pool.findIndex(t => t.id === tid);
      const startIdx = idx !== -1 ? idx : 0;
      if (typeof playingSourceLabel !== 'undefined') playingSourceLabel = 'Fresh Drops';
      if (typeof playingSourcePlaylist !== 'undefined') playingSourcePlaylist = '';
      playingQueue = [...pool];
      originalQueue = [...pool];
      currentIndex = startIdx;
      loadTrack(playingQueue[startIdx]);
      audioEl.play().catch(() => {});
      syncHomeFreshActiveState();
    }

    function playStageFreshQueue() {
      const pool = getCachedFreshSortedPool();
      if (!pool.length) return;
      playHomeFreshTrack(safeEnc(pool[0].id));
      showToast(`Playing ${pool.length} Fresh Drops`);
    }

