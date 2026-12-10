    // === BUCKET 1: COLLECTOR PROFILE, TASTE PASSPORT, OFFLINE SANCTUARY & PWA INSTALL ===
    let tasteProfile = { plays: {}, skips: {}, rooms: {}, artists: {}, eras: {}, totalPlays: 0, blindReveals: 0 };
    try {
      const rawTaste = localStorage.getItem('songdrop_taste_v1');
      if (rawTaste) {
        const parsed = JSON.parse(rawTaste);
        if (parsed && typeof parsed === 'object') tasteProfile = { ...tasteProfile, ...parsed };
      }
    } catch (e) {}
    let userProfile = { alias: '', accent: 'amber', joinedAt: new Date().toISOString().slice(0, 7) };
    try {
      const rawProf = localStorage.getItem('songdrop_profile_v1');
      if (rawProf) userProfile = { ...userProfile, ...JSON.parse(rawProf) };
      else localStorage.setItem('songdrop_profile_v1', JSON.stringify(userProfile));
    } catch (e) {}
    let userPrefs = { defaultShuffle: localStorage.getItem('poabm_shuffle') === 'true' };
    try {
      const rawPrefs = localStorage.getItem('songdrop_prefs_v1');
      if (rawPrefs) userPrefs = { ...userPrefs, ...JSON.parse(rawPrefs) };
    } catch (e) {}

    let deferredInstallPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      syncPwaInstallRow();
    });

    function syncPwaInstallRow() {
      const row = document.getElementById('profile-pwa-install-row');
      const sub = document.getElementById('profile-pwa-install-sub');
      const btn = document.getElementById('btn-pwa-install');
      if (!row) return;
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
      if (isStandalone || (tg && tg.initData)) { row.classList.add('hidden'); return; }
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
      if (deferredInstallPrompt) {
        row.classList.remove('hidden');
        if (sub) sub.textContent = 'Install for instant offline-ready launch';
        if (btn) btn.classList.remove('hidden');
      } else if (isIOS) {
        row.classList.remove('hidden');
        if (sub) sub.textContent = 'Tap Share → Add to Home Screen in Safari';
        if (btn) btn.classList.add('hidden');
      } else {
        row.classList.add('hidden');
      }
    }

    async function triggerPwaInstall() {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try { await deferredInstallPrompt.userChoice; } catch (e) {}
      deferredInstallPrompt = null;
      syncPwaInstallRow();
    }

    function syncOfflineSanctuaryUI() {
      const isOff = navigator.onLine === false;
      document.body.classList.toggle('is-offline', isOff);
      const banner = document.getElementById('offline-status-banner');
      const txt = document.getElementById('offline-status-text');
      if (banner) banner.classList.toggle('hidden', !isOff);
      if (txt) txt.textContent = `Offline · ${offlineTrackIds.size} track${offlineTrackIds.size === 1 ? '' : 's'} ready`;
      document.querySelectorAll('[data-track-id]').forEach(row => {
        const tid = row.getAttribute('data-track-id');
        row.setAttribute('data-offline-ready', offlineTrackIds.has(String(tid)) ? '1' : '0');
      });
    }
    window.addEventListener('offline', syncOfflineSanctuaryUI);
    window.addEventListener('online', syncOfflineSanctuaryUI);

    function getLiveTelegramUser() {
      const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
      if (liveTg && liveTg.initDataUnsafe && liveTg.initDataUnsafe.user && liveTg.initDataUnsafe.user.id) {
        return liveTg.initDataUnsafe.user;
      }
      // Fallback 1: parse raw initData string
      const rawInit = (liveTg && liveTg.initData) ? liveTg.initData : '';
      if (rawInit) {
        try {
          const uStr = new URLSearchParams(rawInit).get('user');
          if (uStr) {
            const parsed = JSON.parse(uStr);
            if (parsed && parsed.id) return parsed;
          }
        } catch (e) {}
      }
      // Fallback 2: parse #tgWebAppData from URL hash if SDK hasn't hydrated yet
      try {
        const hash = (window.location.hash || '').replace(/^#/, '');
        if (hash.includes('tgWebAppData=')) {
          const tgData = new URLSearchParams(hash).get('tgWebAppData');
          if (tgData) {
            const uStr = new URLSearchParams(tgData).get('user');
            if (uStr) {
              const parsed = JSON.parse(uStr);
              if (parsed && parsed.id) return parsed;
            }
          }
        }
      } catch (e) {}
      return null;
    }

    function getStoredTelegramWebUser() {
      try {
        const raw = localStorage.getItem('songdrop_tg_auth_v1');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return (parsed && parsed.id) ? parsed : null;
      } catch (e) { return null; }
    }

    let tgPollTimer = null;
    let pendingTgAuthToken = null;

    async function pollTelegramAuthToken() {
      if (!pendingTgAuthToken) return;
      try {
        const res = await fetch(`/api/auth/telegram?token=${encodeURIComponent(pendingTgAuthToken)}`, { cache: 'no-store' });
        const data = await res.json();
        if (data && data.ok && data.status === 'ok' && data.user) {
          pendingTgAuthToken = null;
          if (tgPollTimer) { clearInterval(tgPollTimer); tgPollTimer = null; }
          localStorage.setItem('songdrop_tg_auth_v1', JSON.stringify(data.user));
          renderHeaderProfileAvatar();
          renderUserProfileSheet();
          showToast(`Connected as ${data.user.first_name || 'Telegram Collector'}`);
        } else if (data && data.status === 'expired') {
          pendingTgAuthToken = null;
          if (tgPollTimer) { clearInterval(tgPollTimer); tgPollTimer = null; }
        }
      } catch (e) {}
    }

    window.addEventListener('focus', () => { if (pendingTgAuthToken) pollTelegramAuthToken(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && pendingTgAuthToken) pollTelegramAuthToken();
    });

    async function startTelegramOneTapAuth() {
      const btn = document.getElementById('btn-tg-onetap');
      const sub = document.getElementById('profile-tg-auth-sub');
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/api/auth/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'start' })
        });
        const data = await res.json();
        if (!res.ok || !data || !data.ok || !data.deep_link || !data.token) {
          showToast('Could not start Telegram connect');
          if (btn) btn.disabled = false;
          return;
        }
        pendingTgAuthToken = data.token;
        if (sub) sub.textContent = 'Tap Start in Telegram, then return here…';
        if (tgPollTimer) clearInterval(tgPollTimer);
        tgPollTimer = setInterval(pollTelegramAuthToken, 2000);
        setTimeout(() => {
          if (pendingTgAuthToken === data.token) {
            pendingTgAuthToken = null;
            if (tgPollTimer) { clearInterval(tgPollTimer); tgPollTimer = null; }
            if (sub) sub.textContent = '1-tap via Telegram app — no phone number needed';
          }
        }, 300000);
        window.open(data.deep_link, '_blank', 'noopener');
      } catch (e) {
        showToast('Network error starting Telegram connect');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    function signOutTelegramWeb() {
      try { localStorage.removeItem('songdrop_tg_auth_v1'); } catch (e) {}
      pendingTgAuthToken = null;
      if (tgPollTimer) { clearInterval(tgPollTimer); tgPollTimer = null; }
      renderHeaderProfileAvatar();
      renderUserProfileSheet();
      showToast('Signed out of Telegram');
    }

    function getCollectorIdentity() {
      const miniAppUser = getLiveTelegramUser();
      const webTgUser = miniAppUser ? null : getStoredTelegramWebUser();
      const tgUser = miniAppUser || webTgUser;
      if (tgUser) {
        const fullName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() || (tgUser.username ? `@${tgUser.username}` : 'Collector');
        return {
          isTelegram: true,
          isMiniApp: Boolean(miniAppUser),
          isWebTelegram: Boolean(webTgUser),
          name: fullName,
          handle: tgUser.username ? `@${tgUser.username} · Telegram` : 'Telegram Collector',
          photoUrl: tgUser.photo_url || (tgUser.id ? `/api/auth/telegram?avatar=${encodeURIComponent(tgUser.id)}` : ''),
          initials: fullName.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'SD'
        };
      }
      const name = (userProfile.alias || '').trim() || 'Night Listener';
      return {
        isTelegram: false,
        isMiniApp: false,
        isWebTelegram: false,
        name,
        handle: `Vault Member · Since ${userProfile.joinedAt || '2026'}`,
        photoUrl: '',
        initials: name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'NL'
      };
    }

    function getCollectorTier(plays) {
      if (plays >= 200) return 'Master Archivist';
      if (plays >= 50) return 'Vault Resident';
      if (plays >= 10) return 'Crate Digger';
      return 'First Pressing';
    }

    function getProfileAccentGradient() {
      const map = {
        amber: 'linear-gradient(135deg, #f6b856 0%, #c86a2b 100%)',
        emerald: 'linear-gradient(135deg, #34d399 0%, #059669 100%)',
        rose: 'linear-gradient(135deg, #fb7185 0%, #be123c 100%)',
        ivory: 'linear-gradient(135deg, #f8f4ec 0%, #94a3b8 100%)'
      };
      return map[userProfile.accent] || map.amber;
    }

    function renderProfileAvatarNode(el, id, textClass) {
      if (!el) return;
      el.innerHTML = '';
      const makeFallback = () => {
        const sp = document.createElement('span');
        sp.className = `${textClass} font-black text-black w-full h-full flex items-center justify-center`;
        sp.style.background = getProfileAccentGradient();
        sp.textContent = id.initials;
        return sp;
      };
      if (id.photoUrl) {
        const img = document.createElement('img');
        img.src = id.photoUrl;
        img.alt = id.name;
        img.className = 'w-full h-full object-cover';
        img.onerror = () => {
          el.innerHTML = '';
          el.appendChild(makeFallback());
        };
        el.appendChild(img);
      } else {
        el.appendChild(makeFallback());
      }
    }

    function renderHeaderProfileAvatar() {
      const btn = document.getElementById('btn-user-profile');
      if (!btn) return;
      const id = getCollectorIdentity();
      if (id.photoUrl || id.isTelegram || (userProfile.alias && userProfile.alias.trim())) {
        renderProfileAvatarNode(btn, id, 'text-[11px]');
      } else {
        btn.innerHTML = `<i data-lucide="user" class="w-4 h-4"></i>`;
        scheduleLucideIcons();
      }
    }

    function getMergedRoomPlays() {
      const merged = {};
      Object.entries(tasteProfile.rooms || {}).forEach(([k, v]) => {
        const nk = resolveRoomName(k);
        merged[nk] = (merged[nk] || 0) + (Number(v) || 0);
      });
      return Object.entries(merged).sort((a, b) => b[1] - a[1]);
    }

    function openUserProfileSheet() {
      haptic('light');
      renderUserProfileSheet();
      const sheet = document.getElementById('user-profile-sheet');
      if (sheet) sheet.classList.remove('hidden');
    }

    function closeUserProfileSheet() {
      const sheet = document.getElementById('user-profile-sheet');
      if (sheet) sheet.classList.add('hidden');
      const ed = document.getElementById('profile-alias-editor');
      if (ed) ed.classList.add('hidden');
    }

    function toggleProfileAliasEdit() {
      const ed = document.getElementById('profile-alias-editor');
      const inp = document.getElementById('profile-alias-input');
      if (!ed) return;
      ed.classList.toggle('hidden');
      if (!ed.classList.contains('hidden') && inp) {
        inp.value = userProfile.alias || '';
        inp.focus();
      }
    }

    function saveProfileAlias() {
      const inp = document.getElementById('profile-alias-input');
      if (!inp) return;
      userProfile.alias = inp.value.trim().slice(0, 28);
      try { localStorage.setItem('songdrop_profile_v1', JSON.stringify(userProfile)); } catch (e) {}
      document.getElementById('profile-alias-editor')?.classList.add('hidden');
      renderHeaderProfileAvatar();
      renderUserProfileSheet();
      showToast('Collector profile updated');
    }

    function setProfileAccent(accent) {
      userProfile.accent = accent;
      try { localStorage.setItem('songdrop_profile_v1', JSON.stringify(userProfile)); } catch (e) {}
      renderHeaderProfileAvatar();
      renderUserProfileSheet();
    }

    function toggleDefaultShufflePref(enabled) {
      userPrefs.defaultShuffle = Boolean(enabled);
      try { localStorage.setItem('songdrop_prefs_v1', JSON.stringify(userPrefs)); } catch (e) {}
      isShuffle = userPrefs.defaultShuffle;
      localStorage.setItem('poabm_shuffle', String(isShuffle));
      updateShuffleRepeatUI();
      showToast(enabled ? 'Default Shuffle ON' : 'Default Shuffle OFF');
    }

    async function renderUserProfileSheet() {
      const id = getCollectorIdentity();
      const av = document.getElementById('profile-sheet-avatar');
      const nameEl = document.getElementById('profile-sheet-name');
      const handleEl = document.getElementById('profile-sheet-handle');
      const tierEl = document.getElementById('profile-sheet-tier');
      const editBtn = document.getElementById('btn-edit-profile-alias');
      if (av) renderProfileAvatarNode(av, id, 'text-lg');
      if (nameEl) nameEl.textContent = id.name;
      if (handleEl) handleEl.textContent = id.handle;
      const plays = tasteProfile.totalPlays || 0;
      if (tierEl) tierEl.textContent = getCollectorTier(plays);
      const tierNextEl = document.getElementById('profile-tier-next');
      const tierBarEl = document.getElementById('profile-tier-bar');
      const serialEl = document.getElementById('profile-serial-badge');
      if (serialEl) {
        const seed = Array.from(id.name || 'SD').reduce((a, c) => ((a * 33) + c.charCodeAt(0)) % 9000, 1000);
        serialEl.textContent = `NO. SD-26-${String(seed + 1000).slice(0, 4)}`;
      }
      if (tierNextEl && tierBarEl) {
        const tiers = [
          { min: 0, max: 10, next: 'Crate Digger' },
          { min: 10, max: 50, next: 'Vault Resident' },
          { min: 50, max: 200, next: 'Master Archivist' },
          { min: 200, max: 200, next: null }
        ];
        const curT = tiers.find(t => plays < t.max) || tiers[3];
        if (curT.next) {
          const pct = Math.max(8, Math.min(100, Math.round(((plays - curT.min) / (curT.max - curT.min)) * 100)));
          tierNextEl.textContent = `${curT.max - plays} plays to ${curT.next}`;
          tierBarEl.style.width = `${pct}%`;
        } else {
          tierNextEl.textContent = 'Max Vault Rank Unlocked ✦';
          tierBarEl.style.width = '100%';
        }
      }
      if (editBtn) editBtn.classList.toggle('hidden', id.isTelegram);
      const authCard = document.getElementById('profile-tg-auth-card');
      const signOutRow = document.getElementById('profile-tg-signout-row');
      if (authCard) authCard.classList.toggle('hidden', id.isTelegram);
      if (signOutRow) signOutRow.classList.toggle('hidden', !id.isWebTelegram);

      const topEraEntry = Object.entries(tasteProfile.eras || {}).sort((a, b) => b[1] - a[1])[0];
      const favEra = topEraEntry ? topEraEntry[0] : '—';
      const statsEl = document.getElementById('profile-passport-stats');
      if (statsEl) {
        statsEl.innerHTML = [
          ['Total Plays', (tasteProfile.totalPlays || 0).toLocaleString()],
          ['Liked Cuts', favorites.length.toLocaleString()],
          ['Favorite Era', favEra],
          ['Blind Spins', (tasteProfile.blindReveals || 0).toLocaleString()]
        ].map(([lbl, val]) => `
          <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/10">
            <div class="text-[10px] text-brand-muted uppercase tracking-wider font-semibold">${lbl}</div>
            <div class="text-base font-extrabold text-white mt-0.5 tabular-nums">${escHtml(val)}</div>
          </div>
        `).join('');
      }

      const topRooms = getMergedRoomPlays().slice(0, 3);
      const roomsEl = document.getElementById('profile-top-rooms');
      if (roomsEl) {
        if (topRooms.length) {
          const maxR = topRooms[0][1] || 1;
          roomsEl.innerHTML = `<div class="text-[10px] font-bold uppercase tracking-wider text-brand-muted pt-1">Top Listening Rooms</div>` + topRooms.map(([r, cnt]) => `
            <button type="button" onclick="closeUserProfileSheet(); navigateTo('playlist', '${safeEnc(r)}')" class="w-full text-left p-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 flex items-center gap-2.5 transition-colors">
              <img src="${getPlaylistCoverThumb(r)}" alt="${escHtml(r)}" class="w-9 h-9 rounded-lg object-cover border border-white/10 flex-shrink-0">
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between text-xs gap-2">
                  <span class="font-semibold text-white truncate">${escHtml(r)}</span>
                  <span class="text-[10px] text-amber-300 font-mono flex-shrink-0">${cnt} plays</span>
                </div>
                <div class="h-1 rounded-full bg-white/10 mt-1.5 overflow-hidden">
                  <div class="h-full rounded-full" style="width:${Math.max(12, Math.round((cnt / maxR) * 100))}%; background: linear-gradient(90deg, #e07a38, #f6b856);"></div>
                </div>
              </div>
            </button>
          `).join('');
        } else {
          roomsEl.innerHTML = '';
        }
      }

      const topArts = Object.entries(tasteProfile.artists || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
      const artsEl = document.getElementById('profile-top-artists');
      if (artsEl) {
        if (topArts.length) {
          artsEl.innerHTML = `<div class="text-[10px] font-bold uppercase tracking-wider text-brand-muted pt-1">Most Played Artists</div><div class="flex flex-wrap gap-1.5">` + topArts.map(([aLow, cnt]) => {
            const match = allArtists.find(a => a.name.toLowerCase() === aLow);
            const disp = match ? match.name : aLow;
            return `<button type="button" onclick="closeUserProfileSheet(); navigateTo('artist', '${safeEnc(disp)}')" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs text-white font-semibold"><img src="${getArtistImage(disp)}" class="w-4 h-4 rounded-full object-cover" alt=""><span>${escHtml(disp)}</span><span class="text-[10px] text-brand-muted">${cnt}</span></button>`;
          }).join('') + `</div>`;
        } else {
          artsEl.innerHTML = '';
        }
      }

      const shPref = document.getElementById('pref-default-shuffle');
      if (shPref) shPref.checked = Boolean(userPrefs.defaultShuffle);
      const storEl = document.getElementById('profile-storage-label');
      if (storEl) {
        let mbTxt = '';
        if (navigator.storage && navigator.storage.estimate) {
          try {
            const est = await navigator.storage.estimate();
            mbTxt = ` · ${((est.usage || 0) / (1024 * 1024)).toFixed(1)} MB used`;
          } catch (e) {}
        }
        storEl.textContent = `${offlineTrackIds.size} offline track${offlineTrackIds.size === 1 ? '' : 's'}${mbTxt}`;
      }
      syncPwaInstallRow();
      scheduleLucideIcons();
    }

    function shareListeningPassport() {
      haptic('medium');
      const id = getCollectorIdentity();
      const topRooms = getMergedRoomPlays().slice(0, 3);
      const topArts = Object.entries(tasteProfile.artists || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
      const topEraEntry = Object.entries(tasteProfile.eras || {}).sort((a, b) => b[1] - a[1])[0];
      const canvas = document.createElement('canvas');
      canvas.width = 1080; canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
      bg.addColorStop(0, '#131520'); bg.addColorStop(0.55, '#090a0f'); bg.addColorStop(1, '#140f0a');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, 1080, 1920);
      ctx.strokeStyle = 'rgba(246,184,86,0.28)'; ctx.lineWidth = 3;
      ctx.strokeRect(56, 56, 968, 1808);
      ctx.fillStyle = '#f6b856'; ctx.font = 'bold 28px sans-serif';
      ctx.fillText('THE SONG DROP · LISTENING PASSPORT', 110, 170);
      ctx.fillStyle = '#f8f4ec'; ctx.font = 'bold 74px sans-serif';
      ctx.fillText(id.name.slice(0, 22), 110, 275);
      ctx.fillStyle = '#94a3b8'; ctx.font = '600 32px sans-serif';
      ctx.fillText(`${getCollectorTier(tasteProfile.totalPlays || 0)}  ·  ${tasteProfile.totalPlays || 0} Plays  ·  ${favorites.length} Liked`, 110, 340);
      ctx.fillStyle = '#f6b856'; ctx.font = 'bold 26px sans-serif';
      ctx.fillText('TOP LISTENING ROOMS', 110, 520);
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 48px sans-serif';
      (topRooms.length ? topRooms : [['The Master Vault', 0]]).forEach(([r, c], idx) => {
        ctx.fillText(`${idx + 1}. ${r}`, 110, 600 + idx * 92);
      });
      ctx.fillStyle = '#f6b856'; ctx.font = 'bold 26px sans-serif';
      ctx.fillText('MOST PLAYED ARTISTS', 110, 960);
      ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 44px sans-serif';
      (topArts.length ? topArts : [['Exploring the Vault', 0]]).forEach(([aLow], idx) => {
        const match = allArtists.find(a => a.name.toLowerCase() === aLow);
        ctx.fillText(`${idx + 1}. ${match ? match.name : aLow}`, 110, 1040 + idx * 84);
      });
      if (topEraEntry) {
        ctx.fillStyle = '#f6b856'; ctx.font = 'bold 26px sans-serif';
        ctx.fillText('FAVORITE ERA', 110, 1380);
        ctx.fillStyle = '#ffffff'; ctx.font = 'bold 64px sans-serif';
        ctx.fillText(topEraEntry[0], 110, 1465);
      }
      ctx.fillStyle = '#64748b'; ctx.font = '600 26px sans-serif';
      ctx.fillText('poabm-music.pages.dev', 110, 1790);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'the-song-drop-passport.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Listening Passport saved (.png)');
      }, 'image/png');
    }

    let tasteCreditedTrackId = null;

    function saveTasteProfile() {
      try { localStorage.setItem('songdrop_taste_v1', JSON.stringify(tasteProfile)); } catch (e) {}
    }

    function recordTastePlay(track) {
      if (!track || !track.id || tasteCreditedTrackId === track.id) return;
      tasteCreditedTrackId = track.id;
      tasteProfile.totalPlays = (tasteProfile.totalPlays || 0) + 1;
      tasteProfile.plays[track.id] = (tasteProfile.plays[track.id] || 0) + 1;
      const art = (splitArtists(track.artist || '')[0] || '').toLowerCase();
      if (art) tasteProfile.artists[art] = (tasteProfile.artists[art] || 0) + 1;
      const room = (track.playlists || []).find(p => !isHighlightPl(p));
      if (room) {
        const canonical = resolveRoomName(room);
        tasteProfile.rooms[canonical] = (tasteProfile.rooms[canonical] || 0) + 1;
      }
      const yr = parseInt(track.year || '0', 10);
      if (yr >= 1950 && yr <= 2030) {
        const dec = `${Math.floor(yr / 10) * 10}s`;
        if (!tasteProfile.eras) tasteProfile.eras = {};
        tasteProfile.eras[dec] = (tasteProfile.eras[dec] || 0) + 1;
      }
      saveTasteProfile();
      renderLibraryTasteDNA();
    }

    function recordTasteSkip(track) {
      if (!track || !track.id) return;
      tasteProfile.skips[track.id] = (tasteProfile.skips[track.id] || 0) + 1;
      saveTasteProfile();
    }

    function renderLibraryTasteDNA() {
      const el = document.getElementById('lib-taste-dna');
      if (!el) return;
      if (!tasteProfile.totalPlays && !favorites.length && !offlineTrackIds.size) { el.classList.add('hidden'); return; }
      const topRoom = getMergedRoomPlays()[0];
      const topRoomName = topRoom ? topRoom[0] : '';
      el.innerHTML = `
        <button type="button" onclick="openUserProfileSheet()" class="w-full flex flex-wrap items-center justify-between gap-3 text-left group">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-xl bg-amber-400/15 border border-amber-400/25 flex items-center justify-center text-amber-300 flex-shrink-0">
              <i data-lucide="sparkles" class="w-4 h-4" aria-hidden="true"></i>
            </div>
            <div class="min-w-0">
              <div class="text-[10px] font-bold uppercase tracking-widest text-amber-300">Listening Passport</div>
              <p class="text-xs text-slate-300 truncate">${(tasteProfile.totalPlays || 0).toLocaleString()} plays${topRoomName ? ` · Top: <strong class="text-white">${escHtml(topRoomName)}</strong>` : ''}</p>
            </div>
          </div>
          <div class="flex items-center gap-3 text-[11px] text-brand-muted flex-shrink-0">
            <span><strong class="text-white">${favorites.length}</strong> liked</span>
            <span><strong class="text-white">${offlineTrackIds.size}</strong> offline</span>
            <i data-lucide="chevron-right" class="w-3.5 h-3.5 text-slate-400 group-hover:text-amber-300 transition-colors" aria-hidden="true"></i>
          </div>
        </button>
      `;
      el.classList.remove('hidden');
      scheduleLucideIcons();
    }

    function getOnRepeatTracks() {
      const entries = Object.entries(tasteProfile.plays || {}).sort((a, b) => b[1] - a[1]).slice(0, 25);
      return entries.map(([id]) => allTracks.find(t => t.id === id && isTrackVisible(t))).filter(Boolean);
    }

    function getForgottenGemsTracks() {
      const recentSet = new Set((recentTrackIds || []).slice(0, 15));
      return favorites
        .filter(id => !recentSet.has(id))
        .map(id => allTracks.find(t => t.id === id && isTrackVisible(t)))
        .filter(Boolean);
    }

    function playPersonalAutoMix(kind) {
      haptic('medium');
      const tracks = kind === 'repeat' ? getOnRepeatTracks() : getForgottenGemsTracks();
      if (!tracks.length) { showToast('Not enough listening history yet'); return; }
      playingSourcePlaylist = null;
      playingSourceLabel = kind === 'repeat' ? 'On Repeat' : 'Forgotten Gems';
      originalQueue = kind === 'repeat' ? [...tracks] : shuffleArray([...tracks]);
      playingQueue = [...originalQueue];
      currentIndex = 0;
      loadTrack(playingQueue[0]);
      showToast(`Playing ${playingSourceLabel} (${tracks.length} tracks)`);
    }

    function switchLibrarySubtab(tab) {
      renderLibraryTasteDNA();
      currentLibTab = tab;
      ['playlists', 'downloads', 'favorites', 'recent', 'artists'].forEach(t => {
        const btn = document.getElementById(`lib-tab-${t}`);
        if (!btn) return;
        const isActive = t === tab;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        const content = document.getElementById(`lib-content-${t}`);
        if (content) content.classList.toggle('hidden', !isActive);
      });
      if (tab === 'playlists') {
        const repeatList = getOnRepeatTracks();
        const gemsList = getForgottenGemsTracks();
        const autoMixCards = [];
        if (repeatList.length >= 3) {
          autoMixCards.push(`
            <div onclick="playPersonalAutoMix('repeat')" class="group cursor-pointer rounded-2xl p-4 bg-gradient-to-br from-amber-950/65 via-brand-900 to-brand-950 border border-amber-400/20 hover:border-amber-400/45 transition-all flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-[10px] font-bold uppercase tracking-widest text-amber-300">Auto-Mix</div>
                <h4 class="text-sm font-extrabold text-white truncate mt-0.5">On Repeat</h4>
                <p class="text-[11px] text-slate-400 truncate">${repeatList.length} most replayed cuts</p>
              </div>
              <div class="w-10 h-10 rounded-full bg-amber-400 text-black flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
                <i data-lucide="play" class="w-4 h-4 fill-current ml-0.5"></i>
              </div>
            </div>`);
        }
        if (gemsList.length >= 3) {
          autoMixCards.push(`
            <div onclick="playPersonalAutoMix('gems')" class="group cursor-pointer rounded-2xl p-4 bg-gradient-to-br from-emerald-950/60 via-brand-900 to-brand-950 border border-emerald-400/20 hover:border-emerald-400/45 transition-all flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-[10px] font-bold uppercase tracking-widest text-emerald-300">Auto-Mix</div>
                <h4 class="text-sm font-extrabold text-white truncate mt-0.5">Forgotten Gems</h4>
                <p class="text-[11px] text-slate-400 truncate">${gemsList.length} liked tracks you haven't spun lately</p>
              </div>
              <div class="w-10 h-10 rounded-full bg-emerald-400 text-black flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
                <i data-lucide="sparkles" class="w-4 h-4"></i>
              </div>
            </div>`);
        }
        const autoMixHtml = autoMixCards.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${autoMixCards.join('')}</div>` : '';
        const userHtml = autoMixHtml + (userPlaylists.length > 0 ? `
          <div class="space-y-2.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-brand-muted">Your Playlists</h3>
            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
              ${userPlaylists.map(up => {
                return `
                  <div onclick="openUserPlaylist('${up.id}')" class="group cursor-pointer rounded-2xl overflow-hidden glass-panel transition-all hover:-translate-y-1 hover:border-amber-400/40 relative soft-shadow p-2.5 space-y-2">
                    <div class="w-full aspect-square rounded-xl overflow-hidden bg-brand-700 relative">
                      ${renderUserPlaylistCoverHtml(up, false)}
                      <button onclick="event.stopPropagation(); deleteUserPlaylist('${up.id}')" title="Delete Playlist" class="absolute top-2 left-2 p-1.5 rounded-full bg-black/65 hover:bg-rose-500 text-white/80 hover:text-white border border-white/15 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-all">
                        <i data-lucide="trash-2" class="w-3 h-3"></i>
                      </button>
                      <div class="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/65 text-[9px] font-bold text-white border border-white/15">${up.trackIds.length} tracks</div>
                    </div>
                    <div class="px-0.5">
                      <h4 class="text-xs font-bold text-white truncate">${escHtml(up.name)}</h4>
                      <p class="text-[10px] text-brand-muted truncate">${up.note ? escHtml(up.note) : 'Personal Playlist'}</p>
                    </div>
                  </div>`;
              }).join('')}
            </div>
          </div>` : '');

        const validSaved = savedCuratedPlaylists.filter(pl => (catalog.playlists[pl] || 0) > 0);
        const savedHtml = validSaved.length > 0 ? `
          <div class="space-y-2.5 pt-2">
            <h3 class="text-xs font-bold uppercase tracking-wider text-brand-muted">Saved Playlists</h3>
            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
              ${validSaved.map(pl => {
                const count = catalog.playlists[pl] || 0;
                return `
                  <div onclick="navigateTo('playlist', '${safeEnc(pl)}')" class="group cursor-pointer rounded-2xl overflow-hidden glass-panel transition-all hover:-translate-y-1 hover:border-amber-400/40 relative soft-shadow p-2.5 space-y-2">
                    <div class="w-full aspect-square rounded-xl relative bg-brand-700 overflow-hidden">
                      <img loading="lazy" src="${getPlaylistCoverThumb(pl)}" onerror="handleCoverFallback(this, '${safeEnc(pl)}')" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
                      <div class="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-[9px] font-bold text-white/90 border border-white/15 tracking-wider shadow pointer-events-none">
                        ${formatTrackCount(count)}
                      </div>
                      <button type="button" onclick="event.stopPropagation(); playPlaylistDirectly('${safeEnc(pl)}')" aria-label="Play ${escHtml(pl)}" class="card-hover-play">
                        <i data-lucide="play" class="w-5 h-5 fill-current ml-0.5" aria-hidden="true"></i>
                      </button>
                    </div>
                    <div class="px-0.5">
                      <h4 class="text-xs font-bold text-white truncate">${escHtml(pl)}</h4>
                      <p class="text-[10px] text-brand-muted truncate">Saved Room</p>
                    </div>
                  </div>`;
              }).join('')}
            </div>
          </div>` : '';

        const emptyPlHtml = (userPlaylists.length === 0 && validSaved.length === 0) ? `
          <div class="py-14 px-6 text-center rounded-3xl bg-brand-800/40 border border-white/5 space-y-3">
            <div class="w-12 h-12 rounded-2xl bg-amber-400/10 border border-amber-400/20 text-amber-300 flex items-center justify-center mx-auto">
              <i data-lucide="list-music" class="w-5 h-5"></i>
            </div>
            <h4 class="text-sm font-bold text-white">Your Personal Playlists Live Here</h4>
            <p class="text-xs text-brand-muted max-w-sm mx-auto leading-relaxed">Create custom playlists with <strong>+ New Playlist</strong> or bookmark any curated room using the bookmark icon on its page.</p>
            <div class="pt-1 flex items-center justify-center gap-2">
              <button onclick="createUserPlaylistPrompt()" class="px-4 py-2 rounded-full bg-white text-black text-xs font-bold hover:bg-slate-200 transition-colors">+ New Playlist</button>
              <button onclick="switchTab('vault')" class="px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold border border-white/10 transition-colors">Explore Vault</button>
            </div>
          </div>` : '';

        document.getElementById('lib-content-playlists').innerHTML = `
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-bold uppercase tracking-wider text-brand-muted">My Library Playlists</h3>
            <button onclick="createUserPlaylistPrompt()" class="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/10 flex items-center gap-1.5 transition-all">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i>
              <span>New Playlist</span>
            </button>
          </div>
          ${userHtml}
          ${savedHtml}
          ${emptyPlHtml}
        `;
      } else if (tab === 'downloads') {
        renderDownloadsTab();
      } else if (tab === 'artists') {
        renderLibraryArtists('');
      } else if (tab === 'favorites') {
        renderFavoritesTab();
      } else if (tab === 'recent') {
        const recTracks = recentTrackIds.map(id => allTracks.find(t => t.id === id)).filter(Boolean);
        viewTracks = recTracks;
        const box = document.getElementById('lib-content-recent');
        if (recTracks.length === 0) {
          box.innerHTML = `
            <div class="py-20 text-center space-y-3">
              <div class="w-14 h-14 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center mx-auto">
                <i data-lucide="history" class="w-6 h-6"></i>
              </div>
              <h3 class="text-sm font-bold text-white">No Listening History Yet</h3>
              <p class="text-xs text-brand-muted max-w-xs mx-auto">Tracks you play will appear here so you can jump right back in.</p>
            </div>`;
        } else {
          box.innerHTML = `
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs text-brand-muted">${recTracks.length} recently played tracks</span>
              <div class="flex items-center gap-2">
                <button onclick="playViewQueue(false)" class="px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-bold">Play Recent</button>
                <button onclick="clearRecentHistory()" class="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold">Clear</button>
              </div>
            </div>
            <div class="space-y-1.5">${recTracks.map(t => renderTrackRow(t)).join('')}</div>`;
        }
      }
      scheduleLucideIcons();
    }

    function renderLibraryArtists(query) {
      const q = (query || '').toLowerCase();
      const grid = document.getElementById('lib-artists-grid');
      if (q) {
        const filtered = allArtists.filter(a => a.name.toLowerCase().includes(q)).slice(0, 80);
        grid.innerHTML = filtered.length ? filtered.map(art => `
          <div onclick="navigateTo('artist', '${safeEnc(art.name)}')" class="flex items-center gap-3 p-2.5 rounded-2xl glass-panel cursor-pointer transition-all">
            <img decoding="async" src="${art.img || getArtistImage(art.name)}" loading="lazy" class="w-11 h-11 rounded-full object-cover bg-brand-700 border border-white/10 flex-shrink-0">
            <div class="min-w-0">
              <h4 class="text-xs font-bold text-white truncate">${escHtml(art.name)}</h4>
              <p class="text-[10px] text-brand-muted">${art.count} tracks</p>
            </div>
          </div>
        `).join('') : '<div class="col-span-full py-12 text-center text-xs text-brand-muted">No artists match your filter.</div>';
        return;
      }
      const followedObjs = followedArtists.map(name => allArtists.find(a => a.name === name)).filter(Boolean);
      grid.innerHTML = followedObjs.length ? followedObjs.map(art => `
        <div onclick="navigateTo('artist', '${safeEnc(art.name)}')" class="flex items-center gap-3 p-2.5 rounded-2xl glass-panel cursor-pointer transition-all">
          <img decoding="async" src="${art.img || getArtistImage(art.name)}" loading="lazy" class="w-11 h-11 rounded-full object-cover bg-brand-700 border border-white/10 flex-shrink-0">
          <div class="min-w-0">
            <h4 class="text-xs font-bold text-white truncate">${escHtml(art.name)}</h4>
            <p class="text-[10px] text-brand-muted">${art.count} tracks</p>
          </div>
        </div>
      `).join('') : `
        <div class="col-span-full py-16 text-center space-y-3 rounded-3xl bg-white/[0.02] border border-white/5">
          <div class="w-12 h-12 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center mx-auto">
            <i data-lucide="user-plus" class="w-5 h-5"></i>
          </div>
          <h3 class="text-sm font-bold text-white">No Followed Artists Yet</h3>
          <p class="text-xs text-brand-muted max-w-xs mx-auto">Search above or tap Follow on any artist page to pin them here.</p>
        </div>`;
      scheduleLucideIcons();
    }
    document.getElementById('artist-filter-input').addEventListener('input', e => renderLibraryArtists(e.target.value.trim()));

    function renderTrackRow(t, rowIndex = -1) {
      const activeTrack = playingQueue[currentIndex];
      const isActive = !!(activeTrack && activeTrack.id === t.id);
      const isCurrent = isPlaying && isActive;
      const isFav = favorites.includes(t.id);
      const plBadge = (currentView === 'playlist') ? '' : ((t.playlists && t.playlists[0]) || '');
      const rowSf = (currentView === 'playlist' && currentPlaylistTarget && t.playlist_subfilters && t.playlist_subfilters[currentPlaylistTarget])
        ? t.playlist_subfilters[currentPlaylistTarget]
        : (t.sub_filter || '');
      const idxStr = rowIndex >= 0 ? String(rowIndex + 1).padStart(2, '0') : '';
      const yrStr = t.year ? String(t.year).slice(0, 4) : '';
      return `
        <div data-track-id="${t.id}" onpointerdown="warmTrackById('${t.id}')" onclick="playTrackFromView('${t.id}')" class="cv-auto-row group flex items-center justify-between gap-2.5 sm:gap-3 p-2 sm:p-2.5 rounded-xl transition-all cursor-pointer border ${isActive ? 'track-row-active text-white shadow-sm' : 'glass-panel border-transparent hover:border-white/10 text-slate-300 hover:bg-white/[0.04]'}">
          <div class="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            ${idxStr ? `<span class="hidden md:inline-block w-6 text-right text-[11px] font-mono text-slate-500 flex-shrink-0 tabular-nums">${idxStr}</span>` : ''}
            <div class="relative w-11 h-11 rounded-xl overflow-hidden bg-brand-700 border border-white/10 flex-shrink-0 shadow-sm">
              <img decoding="async" src="${getTrackCover(t)}" loading="lazy" onerror="this.onerror=null; this.src=getTrackCoverFallback('${safeEnc((t.playlists || []).join(';'))}');" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300">
              <div data-row-play-ov class="absolute inset-0 bg-black/45 flex items-center justify-center ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity">
                ${isCurrent ? '<i data-lucide="volume-2" class="w-4 h-4 text-amber-400 animate-pulse"></i>' : (isActive ? '<i data-lucide="pause" class="w-4 h-4 text-amber-300"></i>' : '<i data-lucide="play" class="w-4 h-4 fill-current text-white"></i>')}
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <h4 data-row-title class="text-xs sm:text-sm font-semibold truncate ${isActive ? 'text-amber-300 font-bold' : 'text-slate-100 group-hover:text-white'}">${escHtml(t.title)}</h4>
                ${plBadge ? `<span class="hidden md:inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-white/5 text-slate-400 border border-white/5 truncate max-w-[175px]">${escHtml(plBadge)}</span>` : ''}
                ${rowSf ? `<span class="hidden lg:inline-block px-1.5 py-0.5 rounded text-[9px] font-medium bg-amber-400/10 text-amber-300/90 border border-amber-400/20 truncate max-w-[130px]">${escHtml(rowSf)}</span>` : ''}
              </div>
              <div class="flex items-center gap-1.5 text-[11px] text-brand-muted mt-0.5 min-w-0">
                <span class="truncate flex-shrink-0 max-w-[65%]">${splitArtists(t.artist).map(a => `<span onclick="event.stopPropagation(); navigateTo('artist', '${safeEnc(a)}')" class="text-slate-300 hover:text-white hover:underline cursor-pointer">${escHtml(a)}</span>`).join('<span class="text-slate-500">, </span>')}</span>
                ${t.album ? `<span class="text-slate-500 truncate min-w-0">• ${escHtml(t.album)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="flex items-center gap-0.5 sm:gap-1.5 text-xs text-brand-muted flex-shrink-0">
            ${yrStr ? `<span class="hidden lg:inline text-[11px] font-mono text-slate-500 mr-1.5 tabular-nums">${yrStr}</span>` : ''}
            <span class="hidden sm:inline text-[11px] font-mono text-slate-400 mr-1 tabular-nums">${t.duration_formatted}</span>
            <button onclick="addTrackToUserPlaylistPrompt('${t.id}', event)" class="icon-hit-expand p-2 rounded-lg opacity-80 hover:opacity-100 hover:bg-white/10 text-slate-400 hover:text-amber-300 transition-all" title="Add to Personal Playlist">
              <i data-lucide="folder-plus" class="w-4 h-4"></i>
            </button>
            <button onclick="addTrackToQueue(event, '${t.id}')" class="icon-hit-expand p-2 rounded-lg opacity-80 hover:opacity-100 hover:bg-white/10 text-slate-400 hover:text-sky-300 transition-all" title="Add to Up Next Queue">
              <i data-lucide="list-plus" class="w-4 h-4"></i>
            </button>
            <button data-row-heart onclick="toggleFavorite(event, '${t.id}')" class="icon-hit-expand p-2 rounded-lg hover:bg-white/10 transition-colors ${isFav ? 'text-rose-400' : 'text-slate-500 hover:text-white'}" title="${isFav ? 'Liked' : 'Like'}">
              <i data-lucide="heart" class="w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}"></i>
            </button>
          </div>
        </div>
      `;
    }

    let currentPlaylistAllTracks = [];
    let currentPlaylistActiveFilter = 'ALL';
    let currentPlaylistSearch = '';
    let currentPlaylistSort = 'curated';
    let plRenderedCount = 0;
    const PL_CHUNK_SIZE = 35;
    let plObserver = null;
    let plStickyObserver = null;

    function getPlaylistLightboxCaption() {
      const title = document.getElementById('pl-hero-title')?.textContent || currentPlaylistTarget || '';
      const meta = PLAYLIST_COVER_META[currentPlaylistTarget];
      return meta && meta.artist ? `${title} · Cover Portrait: ${meta.artist}` : title;
    }

    function initPlaylistStickyObserver() {
      const heroCta = document.getElementById('pl-hero-cta-row');
      const stickyBar = document.getElementById('pl-sticky-bar');
      if (!heroCta || !stickyBar) return;
      if (plStickyObserver) { plStickyObserver.disconnect(); plStickyObserver = null; }
      plStickyObserver = new IntersectionObserver((entries) => {
        const isVisible = entries[0] && entries[0].isIntersecting;
        stickyBar.classList.toggle('is-hidden', isVisible);
      }, { rootMargin: '-72px 0px 0px 0px', threshold: 0 });
      plStickyObserver.observe(heroCta);
    }

    function syncTrackRowsInContainer(container) {
      if (!container) return;
      const activeTrack = playingQueue[currentIndex];
      const activeId = activeTrack ? String(activeTrack.id) : '';
      const rows = container.querySelectorAll('[data-track-id]');
      if (!rows.length) return;
      rows.forEach(row => {
        const tid = row.getAttribute('data-track-id');
        const isAct = tid === activeId;
        const isCur = isAct && isPlaying;
        const isFav = favorites.includes(tid);
        row.classList.toggle('track-row-active', isAct);
        row.classList.toggle('text-white', isAct);
        row.classList.toggle('shadow-sm', isAct);
        row.classList.toggle('glass-panel', !isAct);
        row.classList.toggle('border-transparent', !isAct);
        const titleEl = row.querySelector('[data-row-title]');
        if (titleEl) {
          titleEl.classList.toggle('text-amber-300', isAct);
          titleEl.classList.toggle('font-bold', isAct);
          titleEl.classList.toggle('text-slate-100', !isAct);
        }
        const ovEl = row.querySelector('[data-row-play-ov]');
        if (ovEl) {
          ovEl.classList.toggle('opacity-100', isAct);
          ovEl.classList.toggle('opacity-0', !isAct);
          ovEl.innerHTML = isCur
            ? '<i data-lucide="volume-2" class="w-4 h-4 text-amber-400 animate-pulse"></i>'
            : (isAct ? '<i data-lucide="pause" class="w-4 h-4 text-amber-300"></i>' : '<i data-lucide="play" class="w-4 h-4 fill-current text-white"></i>');
        }
        const heartBtn = row.querySelector('[data-row-heart]');
        if (heartBtn) {
          heartBtn.classList.toggle('text-rose-400', isFav);
          heartBtn.classList.toggle('text-slate-500', !isFav);
          heartBtn.innerHTML = `<i data-lucide="heart" class="w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}"></i>`;
        }
      });
      scheduleLucideIcons();
    }

    function syncPlaylistRowStates() {
      syncTrackRowsInContainer(document.getElementById('pl-tracks-list'));
    }

    function togglePlaylistSearchDrawer(forceState = null) {
      const box = document.getElementById('pl-inline-search');
      const inp = document.getElementById('pl-search-input');
      if (!box) return;
      const shouldOpen = forceState !== null ? forceState : !box.classList.contains('is-open');
      box.classList.toggle('is-open', shouldOpen);
      if (shouldOpen && inp) {
        setTimeout(() => inp.focus(), 60);
      } else if (!shouldOpen && currentPlaylistSearch) {
        if (inp) inp.value = '';
        onPlaylistSearchInput('');
      }
    }

    function onPlaylistSearchInput(val) {
      currentPlaylistSearch = (val || '').trim();
      applyPlaylistFilter(currentPlaylistActiveFilter || 'ALL');
    }

    function clearPlaylistSearch(closeDrawer = false) {
      const inp = document.getElementById('pl-search-input');
      if (inp) inp.value = '';
      onPlaylistSearchInput('');
      if (closeDrawer) togglePlaylistSearchDrawer(false);
    }

    function initPlaylistObserver() {
      if (plObserver) return;
      const sentinel = document.getElementById('pl-sentinel');
      if (!sentinel) return;

      plObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            renderNextPlaylistChunk();
          }
        });
      }, { rootMargin: '350px' });

      plObserver.observe(sentinel);
    }

    function renderNextPlaylistChunk() {
      const sentinel = document.getElementById('pl-sentinel');
      const listEl = document.getElementById('pl-tracks-list');
      if (!listEl || !viewTracks) return;

      if (plRenderedCount >= viewTracks.length) {
        if (sentinel) sentinel.classList.add('hidden');
        return;
      }

      const nextBatch = viewTracks.slice(plRenderedCount, plRenderedCount + PL_CHUNK_SIZE);
      if (nextBatch.length === 0) {
        if (sentinel) sentinel.classList.add('hidden');
        return;
      }

      const temp = document.createElement('div');
      temp.innerHTML = nextBatch.map((t, i) => renderTrackRow(t, plRenderedCount + i)).join('');
      while (temp.firstChild) {
        listEl.appendChild(temp.firstChild);
      }

      plRenderedCount += nextBatch.length;

      if (plRenderedCount >= viewTracks.length) {
        if (sentinel) sentinel.classList.add('hidden');
      } else {
        if (sentinel) sentinel.classList.remove('hidden');
      }

      scheduleLucideIcons();
    }

    const ROOM_RENAME_MAP = {
      'Feel Peace': 'Quietude',
      'Avant-Garde & Oddities': 'Strange Frequencies',
      'Sonic Epics (7 Min+)': 'Grand Odysseys',
      'Cover Versions': 'Reimagined',
      'Soundtracks': 'Cinema & Scores'
    };
    function resolveRoomName(name) {
      return ROOM_RENAME_MAP[name] || name;
    }

    function paceCuratedOrder(tracks, plName = '') {
      if (!tracks || tracks.length <= 2) return [...(tracks || [])];
      const coverMeta = PLAYLIST_COVER_META[plName];
      const coverArtLow = (coverMeta && coverMeta.artist) ? coverMeta.artist.toLowerCase() : '';
      const hashStr = (s) => {
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return (h >>> 0) / 4294967295;
      };
      // Group by primary artist and evenly space each artist across [0, 1] (eliminates 35-track artist walls!)
      const byArtist = new Map();
      for (const t of tracks) {
        const primary = (splitArtists(t.artist || '')[0] || t.artist || '').toLowerCase();
        if (!byArtist.has(primary)) byArtist.set(primary, []);
        byArtist.get(primary).push(t);
      }
      const positioned = [];
      let pinnedOpener = null;
      for (const [art, list] of byArtist.entries()) {
        const k = list.length;
        const seed = hashStr(plName + '::' + art);
        list.forEach((t, idx) => {
          if (!pinnedOpener && coverArtLow && (art === coverArtLow || (t.artist || '').toLowerCase().includes(coverArtLow))) {
            pinnedOpener = t;
            return;
          }
          // Evenly distribute k tracks across [0.02, 0.98] with deterministic per-artist phase offset
          const pos = ((idx + 0.15 + seed * 0.7) / k);
          positioned.push({ t, pos });
        });
      }
      positioned.sort((a, b) => a.pos - b.pos);
      const pool = positioned.map(x => x.t);
      // Final 3-track splitArtists anti-clump pass
      const out = pinnedOpener ? [pinnedOpener] : [];
      const recentSets = pinnedOpener ? [new Set(splitArtists(pinnedOpener.artist || '').map(a => a.toLowerCase()))] : [];
      while (pool.length > 0) {
        let pick = 0;
        const limit = Math.min(pool.length, 24);
        for (let i = 0; i < limit; i++) {
          const arts = splitArtists(pool[i].artist || '').map(a => a.toLowerCase());
          const clash = arts.some(a => recentSets.some(s => s.has(a)));
          if (!clash) { pick = i; break; }
        }
        const chosen = pool.splice(pick, 1)[0];
        out.push(chosen);
        recentSets.push(new Set(splitArtists(chosen.artist || '').map(a => a.toLowerCase())));
        if (recentSets.length > 3) recentSets.shift();
      }
      return out;
    }

    function renderPlaylistDetail(plName, preserveFilter = false) {
      plName = resolveRoomName(plName);
      recordRecentPlaylist(plName);
      currentPlaylistTarget = plName;
      const conf = plConfig[plName] || {};
      const roomAccent = getPlaylistAccent(plName);
      const coverUrl = getPlaylistCover(plName);
      const rawRoomTracks = allTracks.filter(t => !t.hidden && t.playlists && t.playlists.includes(plName));
      currentPlaylistAllTracks = paceCuratedOrder(rawRoomTracks, plName);
      if (!preserveFilter) {
        currentPlaylistActiveFilter = 'ALL';
        currentPlaylistSearch = '';
        currentPlaylistSort = 'curated';
        const sInp = document.getElementById('pl-search-input');
        if (sInp) sInp.value = '';
        togglePlaylistSearchDrawer(false);
      }

      const plSec = document.getElementById('view-playlist');
      if (plSec) plSec.style.setProperty('--room-accent', roomAccent);
      const bgBlur = document.getElementById('pl-hero-bg-blur');
      if (bgBlur) bgBlur.style.backgroundImage = `url('${coverUrl}')`;

      document.getElementById('pl-hero-img').src = coverUrl;
      const stImg = document.getElementById('pl-sticky-img');
      const stTitle = document.getElementById('pl-sticky-title');
      if (stImg) stImg.src = getPlaylistCoverThumb(plName);
      if (stTitle) stTitle.textContent = plName;

      const coverArtBtn = document.getElementById('pl-hero-cover-artist');
      const coverMeta = PLAYLIST_COVER_META[plName];
      if (coverArtBtn) {
        if (coverMeta && coverMeta.artist) {
          const target = resolveCatalogArtistTarget(coverMeta.artist);
          coverArtBtn.textContent = `Cover · ${coverMeta.artist}`;
          coverArtBtn.onclick = () => navigateTo('artist', target);
          coverArtBtn.classList.remove('hidden');
        } else {
          coverArtBtn.classList.add('hidden');
        }
      }

      updatePlaylistSaveUI();
      document.getElementById('pl-hero-title').textContent = plName;
      const colEl = document.getElementById('pl-hero-col');
      if (colEl) colEl.textContent = conf.col || 'Curated Playlist';
      const descEl = document.getElementById('pl-hero-desc');
      const artistsRowEl = document.getElementById('pl-hero-artists');
      const rawDesc = conf.desc || '';
      const bulletIdx = rawDesc.indexOf('•');
      if (bulletIdx !== -1) {
        const lead = rawDesc.slice(0, bulletIdx).trim();
        const artistsPart = rawDesc.slice(bulletIdx + 1).trim().replace(/\.$/, '');
        if (descEl) descEl.textContent = lead;
        if (artistsRowEl) {
          const btns = artistsPart.split(',').map(a => a.trim()).filter(Boolean).map(a =>
            `<button onclick="navigateTo('artist', '${safeEnc(a)}')" class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-amber-400/10 hover:bg-amber-400/20 text-amber-200 hover:text-amber-100 border border-amber-400/25 transition-colors">${escHtml(a)}</button>`
          ).join('');
          artistsRowEl.innerHTML = btns;
          artistsRowEl.classList.remove('hidden');
          artistsRowEl.classList.add('flex');
        }
      } else {
        if (descEl) descEl.textContent = rawDesc;
        if (artistsRowEl) {
          artistsRowEl.classList.add('hidden');
          artistsRowEl.classList.remove('flex');
        }
      }
      const noteEl = document.getElementById('pl-hero-note');
      const moodsEl = document.getElementById('pl-hero-moods');
      const CURATOR_NOTES = {
        'Trip The Light Fantastic': 'Kinetic disco basslines, radiant pop-rock hooks, and pure dancefloor lift.',
        'Parisian Touch': 'Filtered French house, velvet vocoders, and effortless nocturnal chic.',
        'Indie Euphoria': 'Bright synth-pop choruses and sun-drenched indie anthems built for motion.',
        'Velvet Dancefloor': 'Lush club-pop, sultry mirrorball grooves, and late-night elegance.',
        'Afterhours 2AM': 'Deep hypnotic electronics, UK garage textures, and 2AM headphone immersion.',
        'Midnight Chrome': 'Neon-lit synthwave, dark electro pulses, and rain on midnight asphalt.',
        'Warehouse 90s': 'Raw breakbeats, acid basslines, and unfiltered 90s rave electricity.',
        'Neon & New Wave': 'Cold analog synths, sharp 80s romanticism, and monochrome neon glow.',
        'Kinetic Indie': 'Electric guitars, tight rhythms, and midnight city pavement under neon.',
        'Albion & Britrock': 'Rain-slicked cobblestones, sharp hooks, and unmistakable British swagger.',
        'Astral & Psychedelic': 'Kaleidoscopic guitars, cosmic drift, and weightless sonic horizons.',
        'The Prog Odyssey': 'Long-form architecture for listeners who want every minute to unfold a story.',
        'Desert Fuzz': 'Sun-baked stoner riffs, heavy fuzz distortion, and relentless low-end.',
        'Shadowplay': 'Cold basslines, monochrome silhouettes, and post-punk tension.',
        'Obsidian Mass': 'Monumental riffs, crushing dynamics, and dark atmospheric weight.',
        'Classic Rock & Roots': 'Timeless analog warmth from the foundational architects of rock.',
        'Haze & Shoegaze': 'Blur the edges of the room in waves of reverb and feedback.',
        'Punk & 90s Alt': 'Distorted 90s catharsis, raw nerve, and unapologetic volume.',
        'Tears of Solitude': 'Sparse chords and unhurried silence for late-night solitude.',
        'Melancholic Muses': 'Nocturnal confessions and velvet shadows—every track chosen for quiet emotional weight.',
        'Heartstrings': 'Delicate fingerpicking, chamber strings, and songs that ache gently.',
        'Rain & Cigarettes': 'Warm acoustic intimacy for rainy windows and quiet midnight hours.',
        'Quietude': 'Breathable space, felt piano, and stillness without distractions.',
        '3AM Piano & Rain': 'Solo keys, soft pedal resonance, and calm in the quietest hour.',
        'Bedroom Reverie': 'Hazy lo-fi warmth, daydreaming vocals, and soft-focus intimacy.',
        'Dark Americana': 'Dusty gothic folk, haunted storytelling, and wide desert skies.',
        'Subterranean 3AM': 'Slow trip-hop shadows, deep sub-bass, and underground nocturnal drift.',
        'Velvet Soul & R&B': 'Silken neo-soul, smoked-out R&B grooves, and late-night warmth.',
        'Jupiter Jazz': 'Smoky brass, midnight piano, and timeless blue-note poise.',
        'Concrete & Cadence': 'Sharp lyricism, heavy drum pockets, and uncompromising hip-hop craft.',
        'Poetic & Nocturnal Rap': 'Reflective verses, moody jazz-rap loops, and late-night storytelling.',
        'Reimagined': 'Familiar classics reimagined through unexpected voices and arrangements.',
        'Duets & Broken Hearts': 'Two voices in dialogue—tragic, tender, and unforgettable collaborations.',
        'Sunlit Sirens': 'Radiant, fearless, and theatrical art-pop voices stepping out of the shadows.',
        'Cinema & Scores': 'Cinematic scores and silver-screen moments that linger long after the credits.',
        'Grand Odysseys': 'Expansive journeys where patience is rewarded with towering payoffs.',
        'One-Take & Studio Sessions': 'Unfiltered live takes, stripped-back rooms, and pure human presence.',
        'Strange Frequencies': 'Rule-breaking experiments and strange sonic worlds off the beaten map.',
        'Avant-Latino': 'Bold Latin rhythms, art-pop innovation, and nocturnal tropical heat.',
        'Chansons': 'Poetic French vocals, timeless café melancholy, and cinematic grace.',
        'City Pop': '80s Tokyo skyline glow, silky slap-bass funk, and nostalgic summer nights.',
        'Persian Classics': 'Golden-era Persian voices and timeless melodies etched into collective memory.',
        'Persian Indie & Alt': 'Modern Iranian underground bands, fearless lyrics, and post-2000s alt-rock.',
        'Persian Rap': 'Unfiltered Persian street poetry, conscious bars, and raw underground beats.'
      };
      const noteText = conf.note || CURATOR_NOTES[plName] || (isHighlightPl(plName)
        ? `A sonic time-capsule capturing the defining sounds and standout releases of ${plName}.`
        : 'Hand-picked cuts arranged for late-night listening and unbroken flow.');
      if (noteEl) {
        if (noteText) { noteEl.textContent = `"${noteText}"`; noteEl.classList.remove('hidden'); }
        else { noteEl.classList.add('hidden'); }
      }
      if (moodsEl) {
        let pills = [];
        if (conf.moods && conf.moods.length) {
          pills = [...conf.moods];
        } else {
          if (conf.col) pills.push(conf.col.replace(/^The\s+/i, ''));
          const gCnt = {};
          let minY = 9999, maxY = 0;
          for (const t of currentPlaylistAllTracks) {
            const g0 = t.genres && t.genres[0];
            if (g0) gCnt[g0] = (gCnt[g0] || 0) + 1;
            const y = parseInt(t.year || 0, 10);
            if (y >= 1950 && y <= 2030) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
          }
          const topG = Object.entries(gCnt).sort((a, b) => b[1] - a[1])[0];
          if (topG) pills.push(topG[0]);
          if (maxY > 0) pills.push(minY === maxY ? String(maxY) : `${minY}–${maxY}`);
        }
        if (pills.length > 0) {
          moodsEl.innerHTML = pills.map(m => `<span class="px-2 py-0.5 rounded-md text-[10px] font-medium bg-white/5 text-slate-300 border border-white/10">${escHtml(m)}</span>`).join('');
          moodsEl.classList.remove('hidden');
          moodsEl.classList.add('flex');
        } else {
          moodsEl.classList.add('hidden');
          moodsEl.classList.remove('flex');
        }
      }
      updateAmbientGlow(getPlaylistAccent(plName) || conf.color || '#334155');

      const getTrackSubFilter = (t, pl) => {
        if (t.playlist_subfilters && t.playlist_subfilters[pl]) return String(t.playlist_subfilters[pl]).trim();
        // Only fall back to generic t.sub_filter when track has no per-playlist map
        if (!t.playlist_subfilters || Object.keys(t.playlist_subfilters).length === 0) return String(t.sub_filter || '').trim();
        return '';
      };
      const subFilterCounts = {};
      currentPlaylistAllTracks.forEach(t => {
        const sf = getTrackSubFilter(t, plName);
        if (sf) subFilterCounts[sf] = (subFilterCounts[sf] || 0) + 1;
      });

      // Only show meaningful sub-filters (>= 8 tracks AND at least 2 distinct sub-filters so we never show useless 1-track or redundant 1-chip bars!)
      const minSubCount = Math.max(8, Math.floor(currentPlaylistAllTracks.length * 0.06));
      const subFilters = Object.keys(subFilterCounts)
        .filter(sf => subFilterCounts[sf] >= minSubCount)
        .sort((a, b) => subFilterCounts[b] - subFilterCounts[a]);
      const sfWrap = document.getElementById('pl-subfilters-wrapper');
      const sfBar = document.getElementById('pl-subfilters-bar');

      if (subFilters.length >= 2 && sfWrap && sfBar) {
        sfWrap.classList.remove('invisible');
        let pillsHtml = `
          <button onclick="selectPlaylistSubFilter('ALL')" id="sf-pill-ALL" class="sf-pill flex-shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all bg-white text-black shadow-md flex items-center gap-1.5">
            <span>All</span>
            <span class="px-1.5 py-0.5 rounded-full text-[10px] bg-black/10 text-black font-semibold">${currentPlaylistAllTracks.length}</span>
          </button>
        `;
        subFilters.forEach(sf => {
          const count = subFilterCounts[sf];
          const safeSf = safeEnc(sf);
          pillsHtml += `
            <button onclick="selectPlaylistSubFilter('${safeSf}')" id="sf-pill-${safeSf}" class="sf-pill flex-shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium transition-all bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border border-white/10 flex items-center gap-1.5">
              <span>${escHtml(sf)}</span>
              <span class="px-1.5 py-0.5 rounded-full text-[10px] bg-white/10 text-slate-400 font-semibold">${count}</span>
            </button>
          `;
        });
        sfBar.innerHTML = pillsHtml;
        resetRailScroll(sfBar, false);
      } else if (sfWrap) {
        sfWrap.classList.add('invisible');
        if (sfBar) sfBar.innerHTML = '';
      }

      const activeSf = currentPlaylistActiveFilter || 'ALL';
      applyPlaylistFilter(activeSf);
      if (activeSf !== 'ALL') {
        document.querySelectorAll('.sf-pill').forEach(pill => {
          pill.className = 'sf-pill flex-shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium transition-all bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border border-white/10 flex items-center gap-1.5';
          const badge = pill.querySelector('span:last-child');
          if (badge) badge.className = 'px-1.5 py-0.5 rounded-full text-[10px] bg-white/10 text-slate-400 font-semibold';
        });
        const activePill = document.getElementById(`sf-pill-${safeEnc(activeSf)}`);
        if (activePill) {
          activePill.className = 'sf-pill flex-shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all bg-white text-black shadow-md flex items-center gap-1.5';
          const badge = activePill.querySelector('span:last-child');
          if (badge) badge.className = 'px-1.5 py-0.5 rounded-full text-[10px] bg-black/10 text-black font-semibold';
        }
      }

      if (viewTracks[0]) warmTrack(viewTracks[0].message_id);
      if (viewTracks[1]) setTimeout(() => warmTrack(viewTracks[1].message_id), 400);

      initPlaylistObserver();
      initPlaylistStickyObserver();
    }

    function selectPlaylistSubFilter(rawSf) {
      haptic('light');
      const sf = decodeURIComponent(rawSf);
      currentPlaylistActiveFilter = sf;
      if (sf === 'ALL') {
        resetRailScroll(document.getElementById('pl-subfilters-bar'), true);
      } else {
        const activeBtn = document.getElementById(`sf-pill-${rawSf}`);
        if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
          try { activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
        }
      }

      document.querySelectorAll('.sf-pill').forEach(pill => {
        pill.className = 'sf-pill flex-shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium transition-all bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border border-white/10 flex items-center gap-1.5';
        const badge = pill.querySelector('span:last-child');
        if (badge) badge.className = 'px-1.5 py-0.5 rounded-full text-[10px] bg-white/10 text-slate-400 font-semibold';
      });

      const activePill = document.getElementById(rawSf === 'ALL' ? 'sf-pill-ALL' : `sf-pill-${rawSf}`);
      if (activePill) {
        activePill.className = 'sf-pill flex-shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all bg-white text-black shadow-md flex items-center gap-1.5';
        const badge = activePill.querySelector('span:last-child');
        if (badge) badge.className = 'px-1.5 py-0.5 rounded-full text-[10px] bg-black/10 text-black font-semibold';
      }

      applyPlaylistFilter(sf);
    }

    function applyPlaylistFilter(sf) {
      let base = (sf === 'ALL')
        ? [...currentPlaylistAllTracks]
        : currentPlaylistAllTracks.filter(t => (((t.playlist_subfilters && t.playlist_subfilters[currentPlaylistTarget]) || t.sub_filter || '').trim()) === sf);

      if (currentPlaylistSearch) {
        const q = currentPlaylistSearch.toLowerCase();
        base = base.filter(t =>
          (t.title || '').toLowerCase().includes(q) ||
          (t.artist || '').toLowerCase().includes(q) ||
          (t.album || '').toLowerCase().includes(q)
        );
      }

      if (currentPlaylistSort === 'artist') {
        base.sort((a, b) => (a.artist || '').localeCompare(b.artist || '') || (a.title || '').localeCompare(b.title || ''));
      } else if (currentPlaylistSort === 'newest') {
        base.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
      } else if (currentPlaylistSort === 'oldest') {
        base.sort((a, b) => (parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999));
      } else if (currentPlaylistSort === 'shortest') {
        base.sort((a, b) => (a.duration || 99999) - (b.duration || 99999));
      } else if (currentPlaylistSort === 'longest') {
        base.sort((a, b) => (b.duration || 0) - (a.duration || 0));
      }

      viewTracks = base;

      const totalMin = Math.floor(viewTracks.reduce((a, t) => a + (t.duration || 0), 0) / 60);
      const filterLabel = sf === 'ALL' ? '' : ` · ${sf}`;
      const statsStr = `${viewTracks.length.toLocaleString()} tracks · ${totalMin.toLocaleString()} min${filterLabel}`;
      const statsEl = document.getElementById('pl-hero-stats');
      const stStatsEl = document.getElementById('pl-sticky-stats');
      if (statsEl) statsEl.textContent = statsStr;
      if (stStatsEl) stStatsEl.textContent = statsStr;

      const listEl = document.getElementById('pl-tracks-list');
      if (listEl) listEl.innerHTML = '';
      plRenderedCount = 0;

      if (!viewTracks.length && listEl) {
        listEl.innerHTML = `
          <div class="py-14 text-center space-y-2.5">
            <p class="text-sm text-slate-400">No tracks match your filter in this room.</p>
            <button type="button" onclick="clearPlaylistSearch()" class="px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition-colors">Clear Search</button>
          </div>
        `;
        const sentinel = document.getElementById('pl-sentinel');
        if (sentinel) sentinel.classList.add('hidden');
      } else {
        renderNextPlaylistChunk();
      }
      updatePlaylistNowPlayingJump();
    }

    const PROTECTED_COMMA_ARTISTS = [
      'Tyler, The Creator', 'Black Country, New Road', 'Crosby, Stills, Nash & Young',
      'Crosby, Stills & Nash', 'Earth, Wind & Fire', 'Peter, Paul and Mary',
      'Emerson, Lake & Palmer', 'Blood, Sweat & Tears'
    ];

    function splitArtists(artistStr) {
      if (!artistStr) return [];
      let s = String(artistStr).trim();
      const tokens = {};
      PROTECTED_COMMA_ARTISTS.forEach((b, i) => {
        const re = new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        if (re.test(s)) {
          const ph = `__BAND_${i}__`;
          s = s.replace(re, ph);
          tokens[ph] = b;
        }
      });
      const parts = s.split(/\s*,\s*|\s+(?:feat\.?|ft\.?|with)\s+|\s*;\s*/i);
      const out = [];
      const seen = new Set();
      for (let p of parts) {
        p = p.trim();
        Object.keys(tokens).forEach(ph => { p = p.replaceAll(ph, tokens[ph]); });
        if (!p || p.endsWith('…')) continue;
        const low = p.toLowerCase();
        if (!seen.has(low)) {
          seen.add(low);
          out.push(p);
        }
      }
      return out.length ? out : [String(artistStr).trim()];
    }

    function renderArtistDetail(artistName) {
      currentArtistTarget = artistName;
      const targetLow = artistName.toLowerCase();
      const tracks = allTracks.filter(t => isTrackVisible(t) && splitArtists(t.artist).some(a => a.toLowerCase() === targetLow));
      viewTracks = tracks;
      document.getElementById('artist-hero-img').src = getArtistImage(artistName);
      updateArtistFollowUI();
      document.getElementById('artist-hero-name').textContent = artistName;
      document.getElementById('artist-hero-stats').textContent = `${tracks.length} tracks in The Master Vault`;
      const genres = new Set();
      tracks.forEach(t => t.genres.forEach(g => genres.add(g)));
      document.getElementById('artist-genres-list').innerHTML = Array.from(genres).slice(0, 5).map(g => `
        <button onclick="navigateTo('genre', '${safeEnc(g)}')" class="text-[10px] px-2.5 py-0.5 rounded-full bg-white/5 hover:bg-white/15 text-slate-300 border border-white/10 transition-colors">${escHtml(g)}</button>
      `).join('');
      updateAmbientGlow('#1e293b');
      document.getElementById('artist-tracks-list').innerHTML = tracks.length
        ? tracks.map(t => renderTrackRow(t)).join('')
        : `<div class="py-12 text-center text-sm text-brand-muted">No tracks found for this artist.</div>`;
      if (tracks[0]) warmTrack(tracks[0].message_id);
      if (tracks[1]) setTimeout(() => warmTrack(tracks[1].message_id), 400);
      renderArtistVisualsShelf(artistName);
      scheduleLucideIcons();
    }

    let currentArtistVisuals = [];
    function openArtistVisual(idx) {
      if (!currentArtistVisuals || !currentArtistVisuals[idx]) return;
      currentCinemaList = currentArtistVisuals;
      activeCinemaTab = currentArtistVisuals[idx]._type === 'videos' ? 'videos' : 'live';
      openCinemaModal(idx);
    }
    async function renderArtistVisualsShelf(artistName) {
      const sec = document.getElementById('artist-visuals-section');
      const rail = document.getElementById('artist-visuals-rail');
      const cnt = document.getElementById('artist-visuals-count');
      if (!sec || !rail) return;
      sec.classList.add('hidden');
      const folded = foldSearchText(artistName);
      if (!folded || folded.length < 2) return;
      const data = await ensureVisualsLoaded();
      if (currentArtistTarget !== artistName) return;
      const allVis = [
        ...(data.live || []).map(v => ({ ...v, _type: 'live' })),
        ...(data.videos || []).map(v => ({ ...v, _type: 'videos' }))
      ];
      const escFolded = folded.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryRe = new RegExp(`(^|[^a-z0-9؀-ۿ])${escFolded}($|[^a-z0-9؀-ۿ])`);
      const matches = allVis.filter(v => boundaryRe.test(foldSearchText(`${v.t || ''} ${v.c || ''}`))).slice(0, 12);
      currentArtistVisuals = matches;
      if (!matches.length) return;
      if (cnt) cnt.textContent = `${matches.length} screening${matches.length === 1 ? '' : 's'}`;
      rail.innerHTML = matches.map((v, i) => `
        <div onclick="openArtistVisual(${i})" class="cinema-card group">
          <div class="cinema-thumb-wrap">
            <img loading="lazy" decoding="async" width="480" height="270" data-vid="${escHtml(v.id)}" src="https://i.ytimg.com/vi/${escHtml(v.id)}/mqdefault.jpg" alt="${escHtml(v.t)}">
            <div class="cinema-vignette"></div>
            <div class="cover-top-bar">
              <span class="cover-count-pill" style="letter-spacing:0.12em;">${v._type === 'videos' ? 'FILM' : 'LIVE'}</span>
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
      sec.classList.remove('hidden');
      scheduleLucideIcons();
    }

    let genreRenderLimit = 60;
    function renderGenreTracksSlice() {
      const box = document.getElementById('genre-tracks-list');
      if (!box) return;
      const tracks = viewTracks || [];
      if (!tracks.length) {
        box.innerHTML = `<div class="py-12 text-center text-sm text-brand-muted">No tracks found in this genre.</div>`;
        return;
      }
      const slice = tracks.slice(0, genreRenderLimit);
      const moreBtn = tracks.length > genreRenderLimit
        ? `<div class="pt-3 flex justify-center"><button type="button" onclick="genreRenderLimit += 80; renderGenreTracksSlice();" class="px-5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10 transition-colors">Show More (${tracks.length - genreRenderLimit} remaining)</button></div>`
        : '';
      box.innerHTML = slice.map(t => renderTrackRow(t)).join('') + moreBtn;
      scheduleLucideIcons();
    }

    function renderGenreDetail(genreName) {
      currentGenreTarget = genreName;
      genreRenderLimit = 60;
      const info = catalog.genres[genreName] || { desc: '', gradient: 'from-slate-800 to-brand-900' };
      const tracks = allTracks.filter(t => isTrackVisible(t) && t.genres.includes(genreName));
      viewTracks = tracks;
      document.getElementById('genre-hero-card').className = `p-6 sm:p-8 rounded-3xl bg-gradient-to-br ${info.gradient} border border-white/10 soft-shadow space-y-3`;
      document.getElementById('genre-hero-name').textContent = genreName;
      document.getElementById('genre-hero-desc').textContent = info.desc;
      document.getElementById('genre-hero-stats').textContent = `${tracks.length} tracks in archive`;

      const artCounts = {};
      tracks.forEach(t => { artCounts[t.artist] = (artCounts[t.artist] || 0) + 1; });
      const topGenreArtists = Object.entries(artCounts).sort((a, b) => b[1] - a[1]).slice(0, 10);
      document.getElementById('genre-key-artists').innerHTML = topGenreArtists.map(([aName]) => `
        <div onclick="navigateTo('artist', '${safeEnc(aName)}')" class="flex-shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-full glass-panel cursor-pointer hover:bg-brand-600 transition-colors">
          <img decoding="async" src="${getArtistImage(aName)}" loading="lazy" class="w-6 h-6 rounded-full object-cover">
          <span class="text-xs font-semibold text-white whitespace-nowrap">${escHtml(aName)}</span>
        </div>
      `).join('');

      renderGenreTracksSlice();
      if (tracks[0]) warmTrack(tracks[0].message_id);
      if (tracks[1]) setTimeout(() => warmTrack(tracks[1].message_id), 400);
    }

    function renderListView(param, keepLimit = false) {
      if (!keepLimit) listLimit = 100;
      currentListTarget = param;
      let tracks = allTracks.filter(t => isTrackVisible(t) && !isIranianTrack(t));
      let activeUpl = null;
      const coverEl = document.getElementById('list-hero-cover');
      const noteEl = document.getElementById('list-hero-note');
      const uplActionsEl = document.getElementById('list-upl-actions');
      const uplStudioEl = document.getElementById('list-upl-studio');
      if (coverEl) coverEl.classList.add('hidden');
      if (noteEl) noteEl.classList.add('hidden');
      if (uplActionsEl) { uplActionsEl.classList.add('hidden'); uplActionsEl.classList.remove('flex'); }
      if (uplStudioEl) uplStudioEl.classList.add('hidden');

      if (param && param.startsWith('year:')) {
        const yr = param.split(':')[1];
        tracks = allTracks.filter(t => isTrackVisible(t) && t.year === yr);
        document.getElementById('list-hero-subtitle').textContent = 'Time Machine';
        document.getElementById('list-hero-title').textContent = `Year ${yr}`;
      } else if (param && param.startsWith('upl:')) {
        const uplId = param.slice(4);
        activeUpl = userPlaylists.find(p => p.id === uplId);
        tracks = activeUpl ? activeUpl.trackIds.map(id => allTracks.find(t => t.id === id)).filter(Boolean) : [];
        document.getElementById('list-hero-subtitle').textContent = 'Personal Playlist';
        document.getElementById('list-hero-title').textContent = activeUpl ? activeUpl.name : 'Playlist';
        if (activeUpl && coverEl) {
          coverEl.innerHTML = renderUserPlaylistCoverHtml(activeUpl, true);
          coverEl.classList.remove('hidden');
        }
        if (activeUpl && activeUpl.note && noteEl) {
          noteEl.textContent = `"${activeUpl.note}"`;
          noteEl.classList.remove('hidden');
        }
        if (activeUpl && uplActionsEl) {
          uplActionsEl.classList.remove('hidden');
          uplActionsEl.classList.add('flex');
        }
      } else {
        document.getElementById('list-hero-subtitle').textContent = 'Full Catalog';
        document.getElementById('list-hero-title').textContent = 'All Tracks';
      }
      viewTracks = tracks;
      document.getElementById('list-hero-stats').textContent = `${tracks.length} tracks`;
      let html = '';
      if (activeUpl) {
        html = tracks.length > 0
          ? tracks.slice(0, listLimit).map(t => `
              <div class="flex items-center gap-1.5">
                <div class="flex-1 min-w-0">${renderTrackRow(t)}</div>
                <button onclick="removeTrackFromUserPlaylist(event, '${activeUpl.id}', '${t.id}')" class="p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors flex-shrink-0" title="Remove from Playlist">
                  <i data-lucide="x" class="w-4 h-4"></i>
                </button>
              </div>`).join('')
          : `<div class="py-10 px-4 text-center rounded-2xl bg-brand-800/40 border border-white/5 text-xs text-brand-muted">This playlist has no tracks yet. Use the <strong class="text-white">Crate Digger</strong> below to add tracks in one tap!</div>`;
        renderUplAddStudio(activeUpl);
      } else {
        html = tracks.slice(0, listLimit).map(t => renderTrackRow(t)).join('');
      }
      if (tracks.length > listLimit) {
        html += `<div class="pt-4 text-center"><button onclick="loadMoreListTracks()" class="px-6 py-2.5 rounded-full bg-brand-700 hover:bg-brand-600 text-xs font-bold text-white border border-white/10">Show More (${tracks.length - listLimit} remaining)</button></div>`;
      }
      document.getElementById('list-tracks-container').innerHTML = html;
      scheduleLucideIcons();
    }
    function loadMoreListTracks() { listLimit += 150; renderListView(currentListTarget, true); }

    let uplStudioQuery = '';
    let uplStudioRandomSeed = 0;

    function focusUplStudioSearch() {
      const inp = document.getElementById('upl-studio-search');
      if (inp) { inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => inp.focus(), 200); }
    }

    function addTrackDirectlyToUpl(uplId, trackId) {
      const pl = userPlaylists.find(p => p.id === uplId);
      if (!pl) return;
      if (!pl.trackIds.includes(trackId)) pl.trackIds.push(trackId);
      saveUserPlaylists();
      renderListView(`upl:${uplId}`, true);
      showToast(`Added to "${pl.name}"`);
    }

    function getUplStudioCandidates(upl) {
      const q = uplStudioQuery.trim().toLowerCase();
      if (q) {
        return allTracks.filter(t =>
          isTrackVisible(t) &&
          !upl.trackIds.includes(t.id) &&
          ((t.title || '').toLowerCase().includes(q) || (t.artist || '').toLowerCase().includes(q) || (t.album || '').toLowerCase().includes(q))
        ).slice(0, 12);
      }
      const likedPool = favorites.map(id => allTracks.find(t => t.id === id)).filter(t => t && isTrackVisible(t) && !upl.trackIds.includes(t.id));
      const vaultPool = allTracks.filter(t => isTrackVisible(t) && !upl.trackIds.includes(t.id));
      const combined = [...likedPool.slice(0, 4)];
      const step = Math.max(1, Math.floor(vaultPool.length / 10));
      const offset = (uplStudioRandomSeed * 17) % Math.max(1, vaultPool.length);
      for (let i = 0; combined.length < 10 && i < vaultPool.length; i++) {
        const cand = vaultPool[(offset + i * step) % vaultPool.length];
        if (cand && !combined.some(x => x.id === cand.id)) combined.push(cand);
      }
      return combined;
    }

    function renderUplStudioResultsOnly(uplId) {
      const upl = userPlaylists.find(p => p.id === uplId);
      const resEl = document.getElementById('upl-studio-results');
      if (!upl || !resEl) return;
      const candidates = getUplStudioCandidates(upl);
      resEl.innerHTML = candidates.length ? candidates.map(t => `
        <div class="flex items-center justify-between gap-3 p-2 rounded-xl bg-brand-800/50 hover:bg-brand-800 border border-white/5 transition-colors">
          <div onclick="playTrackFromResonance('${t.id}')" class="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
            <img loading="lazy" src="${getTrackCover(t)}" class="w-10 h-10 rounded-lg object-cover bg-brand-700 flex-shrink-0">
            <div class="min-w-0 flex-1">
              <h4 class="text-xs font-semibold text-white truncate">${escHtml(t.title)}</h4>
              <p class="text-[10px] text-brand-muted truncate">${escHtml(t.artist)}</p>
            </div>
          </div>
          <button onclick="addTrackDirectlyToUpl('${upl.id}', '${t.id}')" class="px-3 py-1.5 rounded-full bg-white/10 hover:bg-amber-400 text-white hover:text-black text-[11px] font-bold flex items-center gap-1 transition-all flex-shrink-0">
            <i data-lucide="plus" class="w-3.5 h-3.5"></i>
            <span>Add</span>
          </button>
        </div>`).join('')
        : `<p class="text-xs text-brand-muted col-span-2 py-4 text-center">No matching tracks found.</p>`;
      scheduleLucideIcons();
    }

    function renderUplAddStudio(upl) {
      const studio = document.getElementById('list-upl-studio');
      if (!studio || !upl) return;
      studio.classList.remove('hidden');
      const q = uplStudioQuery.trim();
      studio.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 class="text-sm font-extrabold text-white tracking-tight">Crate Digger — Add Tracks</h3>
            <p class="text-[11px] text-brand-muted">Search the 7,143-track vault or tap + on curated suggestions</p>
          </div>
          <div class="flex items-center gap-2">
            <div class="relative flex-1 sm:w-72">
              <i data-lucide="search" class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input id="upl-studio-search" type="text" value="${escHtml(uplStudioQuery)}" oninput="uplStudioQuery=this.value; renderUplStudioResultsOnly('${upl.id}')" placeholder="Search title, artist, album..." class="w-full bg-brand-800 text-xs rounded-full pl-9 pr-4 py-2 text-white placeholder-slate-500 border border-white/10 focus:border-amber-400/50 focus:outline-none">
            </div>
            ${!q ? `<button onclick="uplStudioRandomSeed++; renderUplStudioResultsOnly('${upl.id}')" class="px-3 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-[11px] font-semibold border border-white/10 flex items-center gap-1.5 flex-shrink-0" title="Refresh Suggestions"><i data-lucide="sparkles" class="w-3.5 h-3.5 text-amber-300"></i><span>Refresh</span></button>` : ''}
          </div>
        </div>
        <div id="upl-studio-results" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div>
      `;
      renderUplStudioResultsOnly(upl.id);
    }

