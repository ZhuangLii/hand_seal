import { JUTSUS, getJutsuSeals } from '../jutsu/JutsuRegistry';
import { SEALS, SEAL_BY_KEY } from '../jutsu/seals';
import type { JutsuDefinition, SealDifficultyMode, SealKey, SealTrackerSnapshot } from '../types';

export class Hud {
  private startOverlay = document.getElementById('start-overlay')!;
  private trackHud = document.getElementById('seal-track-hud')!;
  private topControls = document.getElementById('top-controls')!;
  private sealDrawer = document.getElementById('seal-drawer')!;
  private webcamWrapper = document.getElementById('webcam-wrapper')!;
  private jutsuHud = document.getElementById('jutsu-hud')!;

  private elementBadge = document.getElementById('track-element-badge')!;
  private jutsuNameEl = document.getElementById('track-jutsu-name')!;
  private jutsuSubEl = document.getElementById('track-jutsu-sub')!;
  private trackStepsEl = document.getElementById('track-steps')!;
  private nextSealTipEl = document.getElementById('next-seal-tip')!;
  private sealBufferEl = document.getElementById('seal-buffer')!;

  private calloutEl = document.getElementById('jutsu-callout')!;
  private calloutSubEl = document.getElementById('callout-sub')!;
  private calloutTitleEl = document.getElementById('callout-title')!;

  private webcamCard = document.getElementById('webcam-card')!;
  private enableCamBtn = document.getElementById('enable-cam-btn')!;
  private closeCamBtn = document.getElementById('close-cam-btn')!;
  private camBadge = document.getElementById('cam-status-badge')!;

  private guideToggleBtn = document.getElementById('guide-toggle-btn')!;
  private viewToggleBtn = document.getElementById('view-toggle-btn')!;
  private atmosphereBtn = document.getElementById('atmosphere-btn')!;
  private muteBtn = document.getElementById('mute-btn')!;
  private toastEl = document.getElementById('toast')!;
  private flashEl = document.getElementById('impact-flash')!;
  private speedLinesEl = document.getElementById('speed-lines')!;

  private jutsuBarEl = document.getElementById('jutsu-bar')!;
  private sealGridEl = document.getElementById('seal-grid')!;

  private jutsuSlots = new Map<string, HTMLButtonElement>();
  private sealTiles = new Map<SealKey, HTMLButtonElement>();
  private toastTimer = 0;
  private calloutTimer = 0;
  private drawerOpen = true;
  private lastCamBadgeText = '';

  public onStartWebcam?: () => void;
  public onStartManual?: () => void;
  public onSelectJutsu?: (jutsu: JutsuDefinition) => void;
  public onManualSeal?: (seal: SealKey) => void;
  public onClearBuffer?: () => void;
  public onChangeMode?: (mode: SealDifficultyMode) => void;
  public onResetTargets?: () => void;
  public onToggleCameraView?: () => void;
  public onToggleAtmosphere?: () => void;
  public onToggleMute?: () => void;
  public onEnableCamera?: () => void;
  public onCloseCamera?: () => void;

  constructor() {
    this.buildJutsuBar();
    this.buildSealDrawer();
    this.bindEvents();
  }

  private buildJutsuBar(): void {
    this.jutsuBarEl.innerHTML = '';
    for (const j of JUTSUS) {
      const btn = document.createElement('button');
      btn.className = `jutsu-slot ${j.element}`;
      btn.innerHTML = `
        <span class="slot-top">${j.element === 'fire' ? '🔥 火遁' : '💧 水遁'}</span>
        <span class="slot-name">${j.name.replace(/^(火遁|水遁) · /, '')}</span>
      `;
      btn.title = `${j.name} — ${j.subtitle}`;
      btn.addEventListener('click', () => this.onSelectJutsu?.(j));
      this.jutsuBarEl.appendChild(btn);
      this.jutsuSlots.set(j.id, btn);
    }
  }

  private buildSealDrawer(): void {
    this.sealGridEl.innerHTML = '';
    for (const s of SEALS) {
      const btn = document.createElement('button');
      btn.className = 'seal-tile';
      btn.title = `${s.zhName} (${s.jpRomaji}) — ${s.tip}`;
      btn.innerHTML = `
        <img src="${s.imagePath}" alt="${s.zhName}" loading="lazy" />
        <span class="tile-name">${s.kanji}</span>
        <span class="tile-key">${s.hotkey}</span>
      `;
      btn.addEventListener('click', () => this.onManualSeal?.(s.key));
      this.sealGridEl.appendChild(btn);
      this.sealTiles.set(s.key, btn);
    }
  }

  private bindEvents(): void {
    document.getElementById('start-webcam-btn')?.addEventListener('click', () => this.onStartWebcam?.());
    document.getElementById('start-manual-btn')?.addEventListener('click', () => this.onStartManual?.());
    document.getElementById('clear-buffer-btn')?.addEventListener('click', () => this.onClearBuffer?.());
    document.getElementById('reset-targets-btn')?.addEventListener('click', () => this.onResetTargets?.());
    this.atmosphereBtn.addEventListener('click', () => this.onToggleAtmosphere?.());
    this.viewToggleBtn.addEventListener('click', () => this.onToggleCameraView?.());
    this.muteBtn.addEventListener('click', () => this.onToggleMute?.());
    this.enableCamBtn.addEventListener('click', () => this.onEnableCamera?.());
    this.closeCamBtn.addEventListener('click', () => this.onCloseCamera?.());
    this.guideToggleBtn.addEventListener('click', () => this.toggleDrawer());

    document.querySelectorAll<HTMLButtonElement>('#mode-toggle button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as SealDifficultyMode | undefined;
        if (!mode) return;
        document.querySelectorAll('#mode-toggle button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.onChangeMode?.(mode);
      });
    });
  }

  public showGameplay(): void {
    this.startOverlay.classList.add('hidden');
    this.trackHud.classList.remove('hidden');
    this.topControls.classList.remove('hidden');
    this.webcamWrapper.classList.remove('hidden');
    this.jutsuHud.classList.remove('hidden');
    this.sealDrawer.classList.toggle('hidden', !this.drawerOpen);
  }

  public toggleDrawer(): void {
    this.drawerOpen = !this.drawerOpen;
    this.sealDrawer.classList.toggle('hidden', !this.drawerOpen);
    this.guideToggleBtn.classList.toggle('active', this.drawerOpen);
  }

  public setCameraVisible(visible: boolean): void {
    this.webcamCard.classList.toggle('hidden', !visible);
    this.enableCamBtn.classList.toggle('hidden', visible);
  }

  public setMuted(muted: boolean): void {
    this.muteBtn.textContent = muted ? '🔇' : '🔊';
  }

  public setAtmosphereLabel(mode: 'night' | 'day'): void {
    this.atmosphereBtn.textContent = mode === 'night' ? '🌙 月夜' : '☀️ 白昼';
    this.atmosphereBtn.classList.toggle('active', mode === 'night');
  }

  public setCameraViewLabel(view: 'third' | 'first'): void {
    this.viewToggleBtn.textContent = view === 'third' ? '👤 第三视角 [V]' : '👁️ 第一视角 [V]';
    this.viewToggleBtn.classList.toggle('active', view === 'third');
  }

  public renderGuidedJutsu(
    jutsu: JutsuDefinition,
    mode: SealDifficultyMode,
    progress: number,
    buffer: SealKey[]
  ): void {
    this.elementBadge.textContent = jutsu.element === 'fire' ? '火遁' : '水遁';
    this.elementBadge.className = `element-badge ${jutsu.element}`;
    this.jutsuNameEl.textContent = jutsu.name.replace(/^(火遁|水遁) · /, '');
    this.jutsuSubEl.textContent = jutsu.jpName;

    this.jutsuSlots.forEach((el, id) => {
      el.classList.toggle('active', id === jutsu.id);
    });

    const seq = getJutsuSeals(jutsu, mode);
    this.trackStepsEl.innerHTML = '';

    seq.forEach((sealKey, idx) => {
      const def = SEAL_BY_KEY[sealKey];
      const card = document.createElement('div');
      card.className = 'step-card';
      if (idx < progress) card.classList.add('done');
      else if (idx === progress) card.classList.add('current');

      card.innerHTML = `
        <img src="${def.imagePath}" alt="${def.zhName}" />
        <span class="step-kanji">${def.kanji}</span>
        <span class="step-hotkey">${def.hotkey}</span>
      `;
      card.title = `点击输入 ${def.zhName} (${def.hotkey})`;
      card.style.cursor = 'pointer';
      card.addEventListener('click', () => this.onManualSeal?.(sealKey));
      this.trackStepsEl.appendChild(card);

      if (idx < seq.length - 1) {
        const arr = document.createElement('span');
        arr.className = 'step-arrow';
        arr.textContent = '→';
        this.trackStepsEl.appendChild(arr);
      }
    });

    const nextKey = seq[Math.min(progress, seq.length - 1)];
    const nextDef = SEAL_BY_KEY[nextKey];
    this.nextSealTipEl.textContent = `下一步：${nextDef.zhName}「${nextDef.kanji}」 (${nextDef.jpRomaji}) — ${nextDef.tip}`;

    // Highlight next needed seal inside right-side drawer
    this.sealTiles.forEach((tile, key) => {
      tile.classList.toggle('needed', key === nextKey);
    });

    this.sealBufferEl.innerHTML = '';
    if (buffer.length === 0) {
      const empty = document.createElement('span');
      empty.style.fontSize = '11px';
      empty.style.color = 'rgba(255,255,255,0.42)';
      empty.textContent = '等待结印…';
      this.sealBufferEl.appendChild(empty);
    } else {
      for (const k of buffer) {
        const chip = document.createElement('span');
        chip.className = 'buf-chip';
        chip.textContent = SEAL_BY_KEY[k].kanji;
        this.sealBufferEl.appendChild(chip);
      }
    }
  }

  public updateTrackerStatus(snap: SealTrackerSnapshot): void {
    let nextText: string;
    if (!snap.active) {
      nextText = '摄像头未开启';
    } else if (!snap.candidateSeal) {
      nextText =
        snap.inferenceMs > 0 ? `双手置于胸前结印 · ${Math.round(snap.inferenceMs)}ms` : '等待结印…';
    } else {
      const def = SEAL_BY_KEY[snap.candidateSeal];
      nextText = `${def.kanji} ${(snap.candidateScore * 100).toFixed(0)}%`;
    }
    if (nextText !== this.lastCamBadgeText) {
      this.lastCamBadgeText = nextText;
      this.camBadge.textContent = nextText;
    }
  }

  public triggerJutsuCallout(jutsu: JutsuDefinition): void {
    this.calloutSubEl.textContent =
      jutsu.element === 'fire' ? 'KATON · 火遁忍术' : 'SUITON · 水遁忍术';
    this.calloutTitleEl.textContent = jutsu.name;
    this.calloutEl.className = `visible ${jutsu.element}`;

    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => {
      this.calloutEl.classList.remove('visible');
      this.calloutEl.classList.add('hidden');
    }, 1650);
  }

  public triggerFlash(element: 'fire' | 'water'): void {
    this.flashEl.className = `${element} active`;
    window.setTimeout(() => {
      this.flashEl.classList.remove('active');
    }, 120);
  }

  public triggerSakugaFlash(durationMs = 75): void {
    this.flashEl.className = 'sakuga';
    window.setTimeout(() => {
      this.flashEl.className = '';
    }, durationMs);
  }

  public triggerSpeedLines(durationMs = 520): void {
    this.speedLinesEl.classList.add('active');
    window.setTimeout(() => {
      this.speedLinesEl.classList.remove('active');
    }, durationMs);
  }

  public showToast(msg: string, ms = 2800): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, ms);
  }
}
