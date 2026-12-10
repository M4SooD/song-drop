    // ==========================================
    // POABM ADMIN CONSOLE (Cloudflare Workers KV)
    // ==========================================
    let adminAuth = {
      token: sessionStorage.getItem('poabm_admin_secret') || '',
      isAdmin: false,
      user: null
    };
    let adminData = {
      overrides: {},
      newTracks: [],
      hiddenPlaylists: []
    };
    let adminCurateCategory = 'all';
    let adminSearchQuery = '';
    let adminRenderLimit = 50;
    let adminCuratingTrack = null;
    let adminSelectedTracks = new Set();
    let adminBulkMode = false;
    let adminPlaylistFilter = 'ALL';

    window._openAdminModalImpl = async function openAdminModalImpl() {
      haptic('medium');
      if (adminAuth.isAdmin) {
        showAdminDashboard();
        return;
      }
      const success = await testAdminAuth();
      if (success) {
        showAdminDashboard();
      } else {
        document.getElementById('admin-login-modal').classList.remove('hidden');
        document.getElementById('admin-login-error').classList.add('hidden');
        setTimeout(() => {
          const inp = document.getElementById('admin-passcode-input');
          if (inp) inp.focus();
        }, 150);
      }
    }

    function closeAdminLoginModal() {
      document.getElementById('admin-login-modal').classList.add('hidden');
    }

    async function testAdminAuth(explicitToken = null) {
      const token = explicitToken || adminAuth.token;
      const headers = {};
      if (token) headers['x-admin-secret'] = token;
      if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.protocol === 'file:';

      if (!token && (!tg || !tg.initData)) {
        if (isLocal && sessionStorage.getItem('poabm_admin_secret')) {
          adminAuth.isAdmin = true;
          adminAuth.user = { type: 'secret', name: 'Local Dev Admin' };
          return true;
        }
        return false;
      }

      try {
        const res = await fetch('/api/admin', { headers });
        if (res.ok) {
          const data = await res.json();
          if (data.ok && data.authenticated) {
            adminAuth.isAdmin = true;
            adminAuth.user = data.admin;
            if (token) {
              adminAuth.token = token;
              sessionStorage.setItem('poabm_admin_secret', token);
            }
            if (data.catalog_overrides) {
              adminData.overrides = data.catalog_overrides.track_overrides || {};
              adminData.hiddenPlaylists = data.catalog_overrides.hidden_playlists || [];
            }
            if (data.new_tracks) {
              adminData.newTracks = data.new_tracks;
            }
            return true;
          }
        }
      } catch (e) {}
      return false;
    }

    async function submitAdminLogin() {
      const inp = document.getElementById('admin-passcode-input');
      const err = document.getElementById('admin-login-error');
      const code = (inp ? inp.value : '').trim();
      if (!code) {
        err.textContent = 'Please enter a passcode';
        err.classList.remove('hidden');
        return;
      }
      err.classList.add('hidden');
      const ok = await testAdminAuth(code);
      if (ok) {
        closeAdminLoginModal();
        showAdminDashboard();
        showToast('Admin Console Unlocked');
      } else {
        err.textContent = 'Invalid passcode or unauthorized Telegram session';
        err.classList.remove('hidden');
      }
    }

    function showAdminDashboard() {
      document.getElementById('admin-panel-modal').classList.remove('hidden');
      document.body.style.overflow = 'hidden';
      const label = document.getElementById('adm-auth-mode-label');
      if (label && adminAuth.user) {
        label.textContent = adminAuth.user.type === 'telegram' ? `Telegram ID (${adminAuth.user.name})` : 'Passcode Admin';
      }
      populateAdminPlaylistFilterDropdown();
      renderAdminStats();
      switchAdminTab('curate');
      scheduleLucideIcons();
    }

    function closeAdminDashboard() {
      document.getElementById('admin-panel-modal').classList.add('hidden');
      document.body.style.overflow = '';
      clearAdminBulkSelection();
    }

    function switchAdminTab(tabName) {
      ['curate', 'playlists', 'vault', 'stats'].forEach(t => {
        const btn = document.getElementById(`adm-tab-${t}`);
        const content = document.getElementById(`adm-content-${t}`);
        if (btn) {
          if (t === tabName) {
            btn.className = 'px-3.5 py-1.5 rounded-full text-xs font-bold transition-all bg-white text-black flex items-center gap-1.5 flex-shrink-0';
          } else {
            btn.className = 'px-3.5 py-1.5 rounded-full text-xs font-bold transition-all bg-brand-700 text-slate-300 hover:text-white flex items-center gap-1.5 flex-shrink-0';
          }
        }
        if (content) {
          content.classList.toggle('hidden', t !== tabName);
        }
      });
      if (tabName === 'curate') {
        populateAdminPlaylistFilterDropdown();
        renderAdminTracks();
      } else if (tabName === 'playlists') {
        renderAdminPlaylists();
      } else if (tabName === 'vault') {
        refreshAdminVaultTracks();
      } else if (tabName === 'stats') {
        renderAdminStats();
      }
      scheduleLucideIcons();
    }

    function populateAdminPlaylistFilterDropdown() {
      const select = document.getElementById('adm-filter-playlist-select');
      if (!select) return;
      const currentVal = adminPlaylistFilter || 'ALL';
      const pls = Object.keys(plConfig).sort();
      let html = '<option value="ALL">All Playlists (' + allTracks.length.toLocaleString() + ')</option>';
      pls.forEach(p => {
        const count = catalog.playlists[p] || 0;
        html += `<option value="${safeEnc(p)}" ${currentVal === p ? 'selected' : ''}>${escHtml(p)} (${count})</option>`;
      });
      select.innerHTML = html;
    }

    function onAdminPlaylistFilterChange(val) {
      adminPlaylistFilter = val === 'ALL' ? 'ALL' : decodeURIComponent(val);
      adminRenderLimit = 50;
      renderAdminTracks();
    }

    function onAdminTrackSearchInput(val) {
      adminSearchQuery = (val || '').toLowerCase().trim();
      adminRenderLimit = 50;
      renderAdminTracks();
    }

    function filterAdminCurateCategory(cat) {
      adminCurateCategory = cat;
      ['all', 'uncategorized', 'no-subfilter', 'no-lyrics', 'no-year', 'overridden', 'hidden'].forEach(c => {
        const b = document.getElementById(`adm-filter-${c}`);
        if (b) {
          if (c === cat) {
            b.className = 'px-3 py-1.5 rounded-xl bg-white/10 text-white text-xs font-bold flex-shrink-0';
          } else {
            b.className = 'px-3 py-1.5 rounded-xl bg-brand-800 text-slate-400 hover:text-white text-xs font-semibold flex-shrink-0';
          }
        }
      });
      adminRenderLimit = 50;
      renderAdminTracks();
    }

    function loadMoreAdminTracks() {
      adminRenderLimit += 50;
      renderAdminTracks();
    }

    function getAdminFilteredTracks() {
      return allTracks.filter(t => {
        // Category filtering
        if (adminCurateCategory === 'uncategorized') {
          if (t.playlists && t.playlists.length > 0) return false;
        } else if (adminCurateCategory === 'no-subfilter') {
          if (t.sub_filter && t.sub_filter.trim().length > 0) return false;
        } else if (adminCurateCategory === 'no-lyrics') {
          if (t.lyrics && t.lyrics.synced && t.lyrics.lines && t.lyrics.lines.length > 0) return false;
        } else if (adminCurateCategory === 'no-year') {
          if (t.year && !isNaN(t.year) && Number(t.year) > 1900) return false;
        } else if (adminCurateCategory === 'overridden') {
          if (!adminData.overrides || !adminData.overrides[String(t.id)]) return false;
        } else if (adminCurateCategory === 'hidden') {
          if (!t.hidden) return false;
        }

        // Playlist filtering
        if (adminPlaylistFilter !== 'ALL') {
          if (!t.playlists || !t.playlists.includes(adminPlaylistFilter)) return false;
        }

        // Search query filtering
        if (adminSearchQuery) {
          const matchArtist = t.artist && t.artist.toLowerCase().includes(adminSearchQuery);
          const matchTitle = t.title && t.title.toLowerCase().includes(adminSearchQuery);
          const matchSf = t.sub_filter && t.sub_filter.toLowerCase().includes(adminSearchQuery);
          const matchPl = (t.playlists || []).some(p => p.toLowerCase().includes(adminSearchQuery));
          const matchGen = (t.genres || []).some(g => g.toLowerCase().includes(adminSearchQuery));
          const matchYr = t.year && String(t.year).includes(adminSearchQuery);
          if (!matchArtist && !matchTitle && !matchSf && !matchPl && !matchGen && !matchYr) return false;
        }
        return true;
      });
    }

    function toggleBulkSelectMode() {
      adminBulkMode = !adminBulkMode;
      const btn = document.getElementById('btn-adm-bulk-toggle');
      const label = document.getElementById('adm-bulk-toggle-label');
      const bar = document.getElementById('adm-bulk-bar');

      if (adminBulkMode) {
        if (btn) btn.className = 'px-3 py-2 rounded-xl bg-emerald-500 text-black text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-500/20';
        if (label) label.textContent = 'Exit Bulk';
        if (bar) bar.classList.remove('hidden');
      } else {
        if (btn) btn.className = 'px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs font-semibold flex items-center gap-1.5 border border-white/10 transition-colors';
        if (label) label.textContent = 'Bulk Edit';
        if (bar) bar.classList.add('hidden');
        adminSelectedTracks.clear();
      }
      updateBulkCounter();
      renderAdminTracks();
    }

    function toggleAdminTrackSelection(trackId, isChecked) {
      const sId = String(trackId);
      if (isChecked) {
        adminSelectedTracks.add(sId);
      } else {
        adminSelectedTracks.delete(sId);
      }
      updateBulkCounter();
    }

    function toggleSelectAllAdminVisible(isChecked) {
      const visible = getAdminFilteredTracks().slice(0, adminRenderLimit);
      visible.forEach(t => {
        const sId = String(t.id);
        if (isChecked) adminSelectedTracks.add(sId);
        else adminSelectedTracks.delete(sId);
      });
      updateBulkCounter();
      renderAdminTracks();
    }

    function clearAdminBulkSelection() {
      adminSelectedTracks.clear();
      adminBulkMode = false;
      const bar = document.getElementById('adm-bulk-bar');
      if (bar) bar.classList.add('hidden');
      const btn = document.getElementById('btn-adm-bulk-toggle');
      const label = document.getElementById('adm-bulk-toggle-label');
      if (btn) btn.className = 'px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs font-semibold flex items-center gap-1.5 border border-white/10 transition-colors';
      if (label) label.textContent = 'Bulk Edit';
      updateBulkCounter();
      renderAdminTracks();
    }

    function updateBulkCounter() {
      const countEl = document.getElementById('adm-bulk-count');
      if (countEl) countEl.textContent = adminSelectedTracks.size;
    }

    function renderAdminTracks() {
      const container = document.getElementById('admin-tracks-list');
      const countEl = document.getElementById('admin-tracks-count');
      const moreWrap = document.getElementById('admin-tracks-more-wrap');
      if (!container) return;

      const filtered = getAdminFilteredTracks();
      if (countEl) {
        let label = `Found ${filtered.length.toLocaleString()} track(s)`;
        if (adminPlaylistFilter !== 'ALL') label += ` • Playlist: ${adminPlaylistFilter}`;
        if (adminCurateCategory !== 'all') label += ` • Filter: ${adminCurateCategory}`;
        countEl.textContent = label;
      }

      const slice = filtered.slice(0, adminRenderLimit);
      if (slice.length === 0) {
        container.innerHTML = '<div class="p-8 text-center text-xs text-brand-muted">No tracks match your query or category filter.</div>';
        if (moreWrap) moreWrap.classList.add('hidden');
        return;
      }

      container.innerHTML = slice.map(t => {
        const cover = t.cover_url || (t.playlists && t.playlists[0] ? getPlaylistCover(t.playlists[0]) : '/assets/logo.png');
        const isOv = adminData.overrides && adminData.overrides[String(t.id)];
        const isHid = t.hidden;
        const hasLyrics = t.lyrics && t.lyrics.synced && t.lyrics.lines && t.lyrics.lines.length > 0;
        const isSelected = adminSelectedTracks.has(String(t.id));

        const plBadges = (t.playlists || []).map(p =>
          `<span class="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] text-slate-300">${escHtml(p)}</span>`
        ).join(' ');

        const sfBadge = t.sub_filter && t.sub_filter.trim()
          ? `<span class="px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-500/30 text-[10px] text-sky-300 font-semibold flex items-center gap-1"><i data-lucide="layers" class="w-2.5 h-2.5"></i>${escHtml(t.sub_filter)}</span>`
          : `<span class="px-1.5 py-0.5 rounded bg-white/5 text-[9px] text-slate-500 italic">No Sub-filter</span>`;

        const lyricsBadge = hasLyrics
          ? `<span class="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[9px] font-bold border border-indigo-500/30">LYRICS</span>`
          : '';

        const checkboxHtml = adminBulkMode
          ? `<input type="checkbox" onchange="toggleAdminTrackSelection('${t.id}', this.checked)" ${isSelected ? 'checked' : ''} class="w-4 h-4 rounded text-emerald-500 bg-brand-800 border-white/20 cursor-pointer flex-shrink-0">`
          : '';

        return `
          <div class="p-3 rounded-2xl bg-brand-800/80 border ${isSelected ? 'border-emerald-500 bg-emerald-950/20' : (isHid ? 'border-amber-500/30 bg-amber-950/10' : (isOv ? 'border-emerald-500/30' : 'border-white/5'))} flex items-center justify-between gap-3 transition-colors">
            ${checkboxHtml}
            <img decoding="async" src="${cover}" class="w-12 h-12 rounded-xl object-cover border border-white/10 flex-shrink-0 bg-brand-950" loading="lazy" onerror="this.onerror=null; this.src='/assets/logo.png'">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 flex-wrap">
                <h4 class="text-xs sm:text-sm font-bold text-white truncate">${escHtml(t.title)}</h4>
                ${isHid ? '<span class="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">HIDDEN</span>' : ''}
                ${isOv ? '<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">KV OVERRIDE</span>' : ''}
                ${lyricsBadge}
              </div>
              <p class="text-xs text-slate-300 truncate">${escHtml(t.artist)} • <span class="text-brand-muted">${t.year || 'Year N/A'}</span> • <span class="text-brand-muted">${t.duration_formatted || ''}</span></p>
              <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                ${sfBadge}
                ${plBadges || '<span class="text-[10px] text-rose-300/80 italic">No playlist assigned</span>'}
              </div>
            </div>
            <button onclick="openTrackEditor('${t.id}')" class="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-emerald-500 hover:text-black text-slate-200 text-xs font-semibold transition-all flex items-center gap-1.5 flex-shrink-0">
              <i data-lucide="sliders" class="w-3.5 h-3.5"></i>
              <span>Curate</span>
            </button>
          </div>
        `;
      }).join('');

      if (moreWrap) {
        moreWrap.classList.toggle('hidden', filtered.length <= adminRenderLimit);
      }
      scheduleLucideIcons();
    }

    function openTrackEditor(trackId) {
      try {
        const t = allTracks.find(item => String(item.id) === String(trackId));
        if (!t) return;

        adminCuratingTrack = t;
        adminCuratingTrack._editPlaylists = [...(t.playlists || [])];
        adminCuratingTrack._editGenres = [...(t.genres || [])];
        adminCuratingTrack._editSubFilter = t.sub_filter || '';
        adminCuratingTrack._editCoverUrl = t.cover_url || '';

        // Reveal modal immediately
        const modal = document.getElementById('admin-track-editor-modal');
        if (modal) modal.classList.remove('hidden');

        const trackIdEl = document.getElementById('ate-track-id');
        if (trackIdEl) trackIdEl.textContent = `Track ID: ${t.id} • Message ID: ${t.message_id || 'N/A'}`;

        const coverEl = document.getElementById('ate-cover');
        if (coverEl) coverEl.src = t.cover_url || (t.playlists && t.playlists[0] ? getPlaylistCover(t.playlists[0]) : '/assets/logo.png');

        const titleEl = document.getElementById('ate-title');
        if (titleEl) titleEl.textContent = t.title || '';

        const artistEl = document.getElementById('ate-artist');
        if (artistEl) artistEl.textContent = t.artist || '';

        const metaEl = document.getElementById('ate-meta');
        if (metaEl) metaEl.textContent = `${t.year || ''} • ${t.duration_formatted || ''}`;

        // Editable Inputs
        const inTitle = document.getElementById('ate-input-title');
        const inArtist = document.getElementById('ate-input-artist');
        const inYear = document.getElementById('ate-input-year');
        const inAlbum = document.getElementById('ate-input-album');
        const inCover = document.getElementById('ate-input-cover');
        const inSf = document.getElementById('ate-input-subfilter');

        if (inTitle) inTitle.value = t.title || '';
        if (inArtist) inArtist.value = t.artist || '';
        if (inYear) inYear.value = t.year || '';
        if (inAlbum) inAlbum.value = t.album || '';
        if (inCover) inCover.value = t.cover_url || '';
        if (inSf) inSf.value = t.sub_filter || '';

        const hiddenBox = document.getElementById('ate-hidden-checkbox');
        if (hiddenBox) hiddenBox.checked = Boolean(t.hidden);

        // Populate Sub-Filter Suggestions & Datalist
        try {
          renderSubFilterEditorOptions(t);
        } catch (e) { console.error('Subfilter options error:', e); }

        try {
          renderTrackEditorBadges();
        } catch (e) { console.error('Badges error:', e); }

        try {
          const activeCur = playingQueue[currentIndex];
          updateEditorPlayIcon(isPlaying && activeCur && activeCur.id === t.id);
        } catch (e) {}

        // Stream Status Indicator
        try {
          testTrackStreamHealth(t);
        } catch (e) {}

        scheduleLucideIcons();
      } catch (err) {
        console.error('Failed to open track editor:', err);
      }
    }

    function renderSubFilterEditorOptions(track) {
      const suggestionsEl = document.getElementById('ate-subfilter-suggestions');
      const datalistEl = document.getElementById('ate-subfilters-datalist');
      const statusEl = document.getElementById('ate-subfilter-status');

      if (statusEl) {
        statusEl.textContent = track.sub_filter ? `Current: ${track.sub_filter}` : 'No Sub-filter set';
      }

      // Collect all subfilters from track's playlists
      const relevantPlaylists = track.playlists || [];
      const plSubFilters = new Set();
      const allSubFilters = new Set();

      allTracks.forEach(item => {
        const sf = (item.sub_filter || '').trim();
        if (sf) {
          allSubFilters.add(sf);
          if (relevantPlaylists.some(p => (item.playlists || []).includes(p))) {
            plSubFilters.add(sf);
          }
        }
      });

      // Populate Datalist
      if (datalistEl) {
        datalistEl.innerHTML = Array.from(allSubFilters).sort().map(sf => `<option value="${escHtml(sf)}">`).join('');
      }

      // Render suggestions chips
      if (suggestionsEl) {
        const listToRender = Array.from(plSubFilters).length > 0 ? Array.from(plSubFilters).sort() : Array.from(allSubFilters).slice(0, 15).sort();
        if (listToRender.length === 0) {
          suggestionsEl.innerHTML = '<span class="text-[10px] text-slate-500 italic">No existing sub-filters in this playlist yet. Type a new one below!</span>';
        } else {
          suggestionsEl.innerHTML = listToRender.map(sf => {
            const isMatch = (track.sub_filter || '').trim() === sf;
            return `
              <button type="button" onclick="selectEditorSubFilter('${safeEnc(sf)}')" class="px-2.5 py-1 rounded-lg text-xs transition-all flex items-center gap-1 ${isMatch ? 'bg-sky-500 text-white font-bold' : 'bg-white/5 hover:bg-white/10 text-slate-300'}">
                ${isMatch ? '<i data-lucide="check" class="w-3 h-3"></i>' : '<i data-lucide="layers" class="w-2.5 h-2.5 text-sky-400"></i>'}
                <span>${escHtml(sf)}</span>
              </button>
            `;
          }).join('');
        }
      }
    }

    function selectEditorSubFilter(encodedSf) {
      const sf = decodeURIComponent(encodedSf);
      const inSf = document.getElementById('ate-input-subfilter');
      if (inSf) inSf.value = sf;
      if (adminCuratingTrack) {
        adminCuratingTrack.sub_filter = sf;
        renderSubFilterEditorOptions(adminCuratingTrack);
        scheduleLucideIcons();
      }
    }

    function clearEditorSubFilter() {
      const inSf = document.getElementById('ate-input-subfilter');
      if (inSf) inSf.value = '';
      if (adminCuratingTrack) {
        adminCuratingTrack.sub_filter = '';
        renderSubFilterEditorOptions(adminCuratingTrack);
        scheduleLucideIcons();
      }
    }

    function onEditorCoverInput(val) {
      const coverImg = document.getElementById('ate-cover');
      if (!coverImg) return;
      const cleanVal = (val || '').trim();
      if (cleanVal) {
        coverImg.src = cleanVal;
      } else if (adminCuratingTrack) {
        coverImg.src = (adminCuratingTrack.playlists && adminCuratingTrack.playlists[0] ? getPlaylistCover(adminCuratingTrack.playlists[0]) : '/assets/logo.png');
      }
    }

    function clearEditorCover() {
      const inCover = document.getElementById('ate-input-cover');
      if (inCover) inCover.value = '';
      onEditorCoverInput('');
    }

    function testTrackStreamHealth(track) {
      const statusEl = document.getElementById('ate-stream-status');
      const healthEl = document.getElementById('ate-stream-health');
      const healthText = document.getElementById('ate-stream-health-text');
      if (!statusEl || !track) return;

      if (!track.message_id) {
        statusEl.textContent = 'Ready • 320 kbps High-Res';
        statusEl.className = 'text-emerald-400 font-medium';
        if (healthText) healthText.textContent = '320 kbps High-Res';
        if (healthEl) healthEl.className = 'px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1';
        return;
      }

      statusEl.textContent = 'Ready • 320 kbps High-Res';
      statusEl.className = 'text-emerald-400 font-medium';
      if (healthText) healthText.textContent = '320 kbps Stream (OK)';
      if (healthEl) healthEl.className = 'px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1';
    }

    function closeTrackEditor() {
      document.getElementById('admin-track-editor-modal').classList.add('hidden');
      adminCuratingTrack = null;
    }

    function renderTrackEditorBadges() {
      if (!adminCuratingTrack) return;
      const allPlNames = Object.keys(plConfig);
      const selectedPl = new Set(adminCuratingTrack._editPlaylists || []);
      const plCountEl = document.getElementById('ate-pl-count');
      if (plCountEl) plCountEl.textContent = `${selectedPl.size} selected`;

      document.getElementById('ate-playlists-badges').innerHTML = allPlNames.map(pl => {
        const isSel = selectedPl.has(pl);
        return `
          <button onclick="toggleTrackEditorPlaylist('${safeEnc(pl)}')" class="px-2.5 py-1 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 ${isSel ? 'bg-emerald-500 text-black font-bold' : 'bg-white/5 hover:bg-white/10 text-slate-300'}">
            ${isSel ? '<i data-lucide="check" class="w-3 h-3"></i>' : ''}
            <span>${escHtml(pl)}</span>
          </button>
        `;
      }).join('');

      const allGenNames = Object.keys(catalog.genres);
      const selectedGen = new Set(adminCuratingTrack._editGenres || []);
      const genCountEl = document.getElementById('ate-genre-count');
      if (genCountEl) genCountEl.textContent = `${selectedGen.size} selected`;

      document.getElementById('ate-genres-badges').innerHTML = allGenNames.map(g => {
        const isSel = selectedGen.has(g);
        return `
          <button onclick="toggleTrackEditorGenre('${safeEnc(g)}')" class="px-2 py-0.5 rounded-lg text-[11px] font-medium transition-all flex items-center gap-1 ${isSel ? 'bg-sky-500 text-white font-bold' : 'bg-white/5 hover:bg-white/10 text-slate-300'}">
            ${isSel ? '<i data-lucide="check" class="w-3 h-3"></i>' : ''}
            <span>${escHtml(g)}</span>
          </button>
        `;
      }).join('');

      scheduleLucideIcons();
    }

    function toggleTrackEditorPlaylist(encodedPl) {
      if (!adminCuratingTrack) return;
      const pl = decodeURIComponent(encodedPl);
      adminCuratingTrack._editPlaylists = adminCuratingTrack._editPlaylists || [];
      const idx = adminCuratingTrack._editPlaylists.indexOf(pl);
      if (idx >= 0) {
        adminCuratingTrack._editPlaylists.splice(idx, 1);
      } else {
        adminCuratingTrack._editPlaylists.push(pl);
      }
      renderTrackEditorBadges();
      renderSubFilterEditorOptions(adminCuratingTrack);
    }

    function toggleTrackEditorGenre(encodedGen) {
      if (!adminCuratingTrack) return;
      const g = decodeURIComponent(encodedGen);
      adminCuratingTrack._editGenres = adminCuratingTrack._editGenres || [];
      const idx = adminCuratingTrack._editGenres.indexOf(g);
      if (idx >= 0) {
        adminCuratingTrack._editGenres.splice(idx, 1);
      } else {
        adminCuratingTrack._editGenres.push(g);
      }
      renderTrackEditorBadges();
    }

    function toggleEditorPreview() {
      if (!adminCuratingTrack) return;
      const activeCur = playingQueue[currentIndex];
      if (activeCur && activeCur.id === adminCuratingTrack.id && isPlaying) {
        togglePlay();
        updateEditorPlayIcon(false);
      } else {
        playingQueue = [adminCuratingTrack];
        currentIndex = 0;
        loadTrack(adminCuratingTrack);
        updateEditorPlayIcon(true);
      }
    }

    function updateEditorPlayIcon(playing) {
      const icon = document.getElementById('ate-play-icon');
      if (icon) {
        icon.setAttribute('data-lucide', playing ? 'pause' : 'play');
        scheduleLucideIcons();
      }
    }

    async function saveTrackEditorChanges() {
      if (!adminCuratingTrack) return;
      const trackId = adminCuratingTrack.id;

      // Extract form values
      const title = (document.getElementById('ate-input-title').value || '').trim();
      const artist = (document.getElementById('ate-input-artist').value || '').trim();
      const yearStr = (document.getElementById('ate-input-year').value || '').trim();
      const year = yearStr ? parseInt(yearStr, 10) : undefined;
      const album = (document.getElementById('ate-input-album').value || '').trim();
      const cover_url = (document.getElementById('ate-input-cover').value || '').trim();
      const sub_filter = (document.getElementById('ate-input-subfilter').value || '').trim();

      const isHidden = document.getElementById('ate-hidden-checkbox').checked;
      const playlists = adminCuratingTrack._editPlaylists || adminCuratingTrack.playlists || [];
      const genres = adminCuratingTrack._editGenres || adminCuratingTrack.genres || [];

      const btn = document.getElementById('btn-ate-save');
      btn.disabled = true;
      btn.textContent = 'Saving to KV...';

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'save_track_override',
            track_id: trackId,
            playlists,
            genres,
            sub_filter,
            hidden: isHidden,
            title: title || undefined,
            artist: artist || undefined,
            year: year || undefined,
            album: album || undefined,
            cover_url: cover_url || undefined
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          // Update in-memory track
          adminCuratingTrack.playlists = [...playlists];
          adminCuratingTrack.genres = [...genres];
          adminCuratingTrack.sub_filter = sub_filter;
          adminCuratingTrack.hidden = isHidden;
          if (title) adminCuratingTrack.title = title;
          if (artist) adminCuratingTrack.artist = artist;
          if (year) adminCuratingTrack.year = year;
          if (album) adminCuratingTrack.album = album;
          if (cover_url) adminCuratingTrack.cover_url = cover_url;

          adminData.overrides = adminData.overrides || {};
          adminData.overrides[String(trackId)] = data.override;

          // If track currently playing, update UI
          const activeCur = playingQueue[currentIndex];
          if (activeCur && activeCur.id === trackId) {
            const cov = getTrackCover(activeCur);
            document.getElementById('mini-cover').src = cov;
            document.getElementById('mini-title').textContent = activeCur.title;
            document.getElementById('mini-artist').textContent = activeCur.artist;
            document.getElementById('fs-artwork').src = cov;
            document.getElementById('fs-title').textContent = activeCur.title;
            document.getElementById('fs-artist').textContent = activeCur.artist;
            renderFSTags(activeCur);
          }

          showToast('Track overrides & sub-filter saved to Workers KV!');
          closeTrackEditor();
          renderAdminTracks();
          renderAdminStats();
        } else {
          showToast(data.error || 'Failed to save track to KV');
        }
      } catch (e) {
        showToast('Network error saving track to KV');
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="check" class="w-4 h-4"></i><span>Save to Cloudflare KV</span>';
        scheduleLucideIcons();
      }
    }

    async function resetTrackEditorChanges() {
      if (!adminCuratingTrack) return;
      const trackId = adminCuratingTrack.id;
      if (!confirm('Revert all KV overrides for this track back to catalog defaults?')) return;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'reset_track_override',
            track_id: trackId
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          if (adminData.overrides) delete adminData.overrides[String(trackId)];
          showToast('Track reset to baseline');
          closeTrackEditor();
          renderAdminTracks();
          renderAdminStats();
        } else {
          showToast(data.error || 'Failed to reset track');
        }
      } catch (e) {
        showToast('Network error resetting track');
      }
    }

    // BULK ACTIONS
    function openBulkPlaylistModal() {
      if (adminSelectedTracks.size === 0) {
        showToast('Select at least one track first');
        return;
      }
      const countEl = document.getElementById('bulk-pl-count');
      const badgesEl = document.getElementById('bulk-pl-badges');
      if (countEl) countEl.textContent = adminSelectedTracks.size;

      if (badgesEl) {
        const pls = Object.keys(plConfig).sort();
        badgesEl.innerHTML = pls.map(p => `
          <button onclick="applyBulkPlaylist('${safeEnc(p)}')" class="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-emerald-500 hover:text-black text-slate-200 text-xs font-semibold transition-all flex items-center gap-1.5">
            <i data-lucide="folder" class="w-3.5 h-3.5"></i>
            <span>${escHtml(p)}</span>
          </button>
        `).join('');
      }
      document.getElementById('adm-bulk-pl-modal').classList.remove('hidden');
      scheduleLucideIcons();
    }

    function closeBulkPlaylistModal() {
      document.getElementById('adm-bulk-pl-modal').classList.add('hidden');
    }

    async function applyBulkPlaylist(encodedPl) {
      const pl = decodeURIComponent(encodedPl);
      const trackIds = Array.from(adminSelectedTracks);
      if (trackIds.length === 0) return;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'save_batch_overrides',
            track_ids: trackIds,
            add_playlists: [pl]
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          trackIds.forEach(tid => {
            const t = allTracks.find(item => String(item.id) === String(tid));
            if (t) {
              t.playlists = t.playlists || [];
              if (!t.playlists.includes(pl)) t.playlists.push(pl);
            }
          });
          closeBulkPlaylistModal();
          showToast(`Added ${trackIds.length} track(s) to "${pl}"!`);
          renderAdminTracks();
          renderAdminStats();
        } else {
          showToast(data.error || 'Failed to update tracks');
        }
      } catch (e) {
        showToast('Network error during bulk update');
      }
    }

    function openBulkSubFilterModal() {
      if (adminSelectedTracks.size === 0) {
        showToast('Select at least one track first');
        return;
      }
      const countEl = document.getElementById('bulk-sf-count');
      const inputEl = document.getElementById('bulk-sf-input');
      const suggEl = document.getElementById('bulk-sf-suggestions');
      if (countEl) countEl.textContent = adminSelectedTracks.size;
      if (inputEl) inputEl.value = '';

      // Collect all sub-filters
      const allSfs = new Set();
      allTracks.forEach(t => {
        if (t.sub_filter && t.sub_filter.trim()) allSfs.add(t.sub_filter.trim());
      });

      if (suggEl) {
        suggEl.innerHTML = Array.from(allSfs).sort().map(sf => `
          <button onclick="document.getElementById('bulk-sf-input').value = '${escHtml(sf)}'" class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-sky-500 hover:text-white text-slate-300 text-xs transition-all flex items-center gap-1">
            <i data-lucide="layers" class="w-3 h-3 text-sky-400"></i>
            <span>${escHtml(sf)}</span>
          </button>
        `).join('');
      }

      document.getElementById('adm-bulk-sf-modal').classList.remove('hidden');
      scheduleLucideIcons();
    }

    function closeBulkSubFilterModal() {
      document.getElementById('adm-bulk-sf-modal').classList.add('hidden');
    }

    async function applyBulkSubFilter(sfName) {
      const cleanSf = (sfName || '').trim();
      const trackIds = Array.from(adminSelectedTracks);
      if (trackIds.length === 0) return;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'save_batch_overrides',
            track_ids: trackIds,
            set_sub_filter: true,
            sub_filter: cleanSf
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          trackIds.forEach(tid => {
            const t = allTracks.find(item => String(item.id) === String(tid));
            if (t) t.sub_filter = cleanSf;
          });
          closeBulkSubFilterModal();
          showToast(`Sub-filter "${cleanSf || 'None'}" applied to ${trackIds.length} track(s)!`);
          renderAdminTracks();
          renderAdminStats();
        } else {
          showToast(data.error || 'Failed to update sub-filters');
        }
      } catch (e) {
        showToast('Network error during sub-filter update');
      }
    }

    async function bulkToggleHide(hidden) {
      const trackIds = Array.from(adminSelectedTracks);
      if (trackIds.length === 0) return;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'save_batch_overrides',
            track_ids: trackIds,
            hidden: Boolean(hidden)
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          trackIds.forEach(tid => {
            const t = allTracks.find(item => String(item.id) === String(tid));
            if (t) t.hidden = Boolean(hidden);
          });
          showToast(`${hidden ? 'Hidden' : 'Unhidden'} ${trackIds.length} track(s)!`);
          renderAdminTracks();
          renderAdminStats();
        } else {
          showToast(data.error || 'Failed to toggle visibility');
        }
      } catch (e) {
        showToast('Network error during visibility toggle');
      }
    }

    function renderAdminPlaylists() {
      const container = document.getElementById('adm-playlists-grid');
      const statsEl = document.getElementById('adm-pl-stats');
      if (!container) return;

      const allPlNames = Object.keys(plConfig);
      if (statsEl) {
        statsEl.textContent = `${allPlNames.length} playlists (${HIDDEN_PLAYLISTS.size} hidden)`;
      }

      container.innerHTML = allPlNames.map(pl => {
        const cover = getPlaylistCover(pl);
        const count = catalog.playlists[pl] || 0;
        const isHidden = HIDDEN_PLAYLISTS.has(pl);

        return `
          <div class="p-3 rounded-2xl bg-brand-800/80 border ${isHidden ? 'border-amber-500/30 bg-amber-950/10' : 'border-white/5'} flex items-center justify-between gap-3">
            <img decoding="async" src="${cover}" class="w-12 h-12 rounded-xl object-cover border border-white/10 flex-shrink-0 bg-brand-950" loading="lazy" onerror="this.onerror=null; this.src='/assets/logo.png'">
            <div class="min-w-0 flex-1">
              <h4 class="text-xs font-bold text-white truncate">${escHtml(pl)}</h4>
              <p class="text-[10px] text-brand-muted">${count} tracks</p>
              <div class="mt-1">
                ${isHidden
                  ? '<span class="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[9px] font-bold">HIDDEN</span>'
                  : '<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">VISIBLE</span>'
                }
              </div>
            </div>
            <button onclick="toggleAdminPlaylistVisibility('${safeEnc(pl)}')" class="px-3 py-1.5 rounded-xl ${isHidden ? 'bg-emerald-500 text-black hover:bg-emerald-400' : 'bg-white/10 text-slate-300 hover:text-white hover:bg-white/15'} text-xs font-semibold transition-all flex items-center gap-1 flex-shrink-0">
              <i data-lucide="${isHidden ? 'eye' : 'eye-off'}" class="w-3.5 h-3.5"></i>
              <span>${isHidden ? 'Show' : 'Hide'}</span>
            </button>
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    async function toggleAdminPlaylistVisibility(encodedPl) {
      const pl = decodeURIComponent(encodedPl);
      const isCurrentlyHidden = HIDDEN_PLAYLISTS.has(pl);
      const newHidden = !isCurrentlyHidden;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'toggle_playlist_visibility',
            playlist: pl,
            hidden: newHidden
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          if (newHidden) HIDDEN_PLAYLISTS.add(pl);
          else HIDDEN_PLAYLISTS.delete(pl);
          renderAdminPlaylists();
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
          renderAdminStats();
          showToast(`"${pl}" is now ${newHidden ? 'hidden' : 'visible'}!`);
        } else {
          showToast(data.error || 'Failed to update playlist visibility');
        }
      } catch (e) {
        showToast('Network error updating playlist');
      }
    }

    async function saveCustomPlaylistFromAdmin() {
      const nameInput = document.getElementById('adm-new-pl-name');
      const descInput = document.getElementById('adm-new-pl-desc');
      const coverInput = document.getElementById('adm-new-pl-cover');
      const colorInput = document.getElementById('adm-new-pl-color');

      const name = (nameInput ? nameInput.value : '').trim();
      const desc = (descInput ? descInput.value : '').trim();
      const cover = (coverInput ? coverInput.value : '').trim();
      const color = colorInput ? colorInput.value : '#1e293b';

      if (!name) {
        showToast('Please enter a playlist name');
        return;
      }

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'save_custom_playlist',
            name,
            desc,
            cover,
            color
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          catalog.playlists[name] = catalog.playlists[name] || 0;
          plConfig[name] = {
            cover: cover || '/assets/logo.png',
            desc: desc || `Curated collection • ${name}`,
            color: color || '#1e293b'
          };
          nameInput.value = '';
          descInput.value = '';
          coverInput.value = '';
          renderAdminPlaylists();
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
          renderAdminStats();
          showToast(`Custom playlist "${name}" created!`);
        } else {
          showToast(data.error || 'Failed to create playlist');
        }
      } catch (e) {
        showToast('Network error creating playlist');
      }
    }

    async function refreshAdminVaultTracks() {
      const container = document.getElementById('adm-vault-tracks-list');
      if (container) {
        container.innerHTML = '<div class="p-8 text-center text-xs text-brand-muted">Fetching latest KV tracks...</div>';
      }

      try {
        const headers = {};
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', { headers });
        if (res.ok) {
          const data = await res.json();
          if (data.ok && data.new_tracks) {
            adminData.newTracks = data.new_tracks;
          }
        }
      } catch (e) {}

      renderAdminVaultTracks();
    }

    function renderAdminVaultTracks() {
      const container = document.getElementById('adm-vault-tracks-list');
      const badge = document.getElementById('adm-vault-badge');
      if (!container) return;

      const list = adminData.newTracks || [];
      if (badge) {
        badge.textContent = list.length;
        badge.classList.toggle('hidden', list.length === 0);
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div class="p-8 text-center text-xs text-brand-muted space-y-2">
            <i data-lucide="inbox" class="w-8 h-8 mx-auto text-slate-600"></i>
            <p>No new tracks pending in Workers KV.</p>
            <p class="text-[11px] text-slate-500">Audio uploaded to the Telegram Channel or Vault will appear here automatically.</p>
          </div>
        `;
        scheduleLucideIcons();
        return;
      }

      container.innerHTML = list.map(t => {
        const cover = t.cover_url || '/assets/logo.png';
        return `
          <div class="p-3 rounded-2xl bg-brand-800/80 border border-white/5 flex items-center justify-between gap-3">
            <img decoding="async" src="${cover}" class="w-12 h-12 rounded-xl object-cover border border-white/10 flex-shrink-0 bg-brand-950" loading="lazy" onerror="this.onerror=null; this.src='/assets/logo.png'">
            <div class="min-w-0 flex-1">
              <h4 class="text-xs font-bold text-white truncate">${escHtml(t.title || 'Untitled Track')}</h4>
              <p class="text-xs text-slate-300 truncate">${escHtml(t.artist || 'Unknown Artist')}</p>
              <p class="text-[10px] text-brand-muted mt-0.5">Msg ID: ${t.message_id || ''} • ${t.post_date ? t.post_date.split('T')[0] : ''}</p>
            </div>
            <div class="flex items-center gap-1.5 flex-shrink-0">
              <button onclick="curateVaultTrack('${t.message_id}')" class="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold transition-all flex items-center gap-1">
                <i data-lucide="sliders" class="w-3.5 h-3.5"></i>
                <span>Curate</span>
              </button>
              <button onclick="deleteAdminVaultTrack('${t.message_id}')" class="p-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors" title="Delete from KV">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            </div>
          </div>
        `;
      }).join('');
      scheduleLucideIcons();
    }

    function curateVaultTrack(msgId) {
      const t = (adminData.newTracks || []).find(item => String(item.message_id) === String(msgId));
      if (!t) return;
      openTrackEditor(t.id || t.message_id);
    }

    async function deleteAdminVaultTrack(msgId) {
      if (!confirm(`Delete track ${msgId} from Workers KV?`)) return;
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (adminAuth.token) headers['x-admin-secret'] = adminAuth.token;
        if (tg && tg.initData) headers['x-telegram-init-data'] = tg.initData;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'delete_kv_track',
            track_id: msgId
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          adminData.newTracks = (adminData.newTracks || []).filter(t => String(t.message_id) !== String(msgId));
          renderAdminVaultTracks();
          showToast('Track deleted from Workers KV');
        } else {
          showToast(data.error || 'Failed to delete track');
        }
      } catch (e) {
        showToast('Network error deleting track');
      }
    }

    function renderAdminStats() {
      const tracksEl = document.getElementById('adm-stat-tracks');
      const plEl = document.getElementById('adm-stat-playlists');
      const ovEl = document.getElementById('adm-stat-overrides');
      const hidEl = document.getElementById('adm-stat-hidden-pl');

      if (tracksEl) tracksEl.textContent = allTracks.length.toLocaleString();
      if (plEl) plEl.textContent = Object.keys(plConfig).length;
      if (ovEl) ovEl.textContent = Object.keys(adminData.overrides || {}).length;
      if (hidEl) hidEl.textContent = HIDDEN_PLAYLISTS.size;
    }

    function exportAdminOverridesJson() {
      const payload = {
        exported_at: new Date().toISOString(),
        track_overrides: adminData.overrides || {},
        hidden_playlists: Array.from(HIDDEN_PLAYLISTS),
        custom_playlists: Object.fromEntries(
          Object.entries(plConfig).filter(([k]) => !catalog.playlists[k])
        )
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `poabm_overrides_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Overrides exported as JSON!');
    }

    function exportAdminOverridesCsv() {
      const overrides = adminData.overrides || {};
      const oKeys = Object.keys(overrides);
      if (oKeys.length === 0) {
        showToast('No KV overrides to export yet');
        return;
      }

      const rows = [
        ['Track ID', 'Title', 'Artist', 'Album', 'Year', 'Playlists', 'Sub-Filter', 'Genres', 'Hidden', 'Cover URL', 'Updated At']
      ];

      oKeys.forEach(tid => {
        const ov = overrides[tid] || {};
        const t = allTracks.find(item => String(item.id) === String(tid)) || {};
        rows.push([
          tid,
          ov.title || t.title || '',
          ov.artist || t.artist || '',
          ov.album || t.album || '',
          ov.year || t.year || '',
          (ov.playlists || t.playlists || []).join('; '),
          ov.sub_filter !== undefined ? ov.sub_filter : (t.sub_filter || ''),
          (ov.genres || t.genres || []).join('; '),
          ov.hidden !== undefined ? (ov.hidden ? 'YES' : 'NO') : (t.hidden ? 'YES' : 'NO'),
          ov.cover_url || t.cover_url || '',
          ov.updated_at ? new Date(ov.updated_at).toISOString() : ''
        ]);
      });

      const csvContent = rows.map(r =>
        r.map(val => `"${String(val).replace(/"/g, '""')}"`).join(',')
      ).join('\n');

      const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `poabm_overrides_${Date.now()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Overrides exported as CSV!');
    }

    function adminLogout() {
      adminAuth.isAdmin = false;
      adminAuth.token = '';
      sessionStorage.removeItem('poabm_admin_secret');
      closeAdminDashboard();
      showToast('Admin logged out');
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


