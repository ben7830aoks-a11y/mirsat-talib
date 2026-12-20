      (function () {
        'use strict';

        // 1. إدارة تبويبات بناء المشاريع داخل قسم تحويل صور إلى فيديوهات
        const hubTabAllBtn = document.getElementById('hubTabAllBtn');
        const hubTabImg2VidBtn = document.getElementById('hubTabImg2VidBtn');
        const hubTabGuideBtn = document.getElementById('hubTabGuideBtn');
        const hubGuideBox = document.getElementById('hubGuideBox');
        const img2vidSection = document.getElementById('images-to-video-section');

        const defaultGuideHtml = hubGuideBox ? hubGuideBox.innerHTML : '';

        function setHubTabActive(activeBtn) {
          [hubTabAllBtn, hubTabImg2VidBtn, hubTabGuideBtn].forEach((btn) => {
            if (!btn) return;
            const isSelected = btn === activeBtn;
            btn.classList.toggle('active', isSelected);
            btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
          });
        }

        if (hubTabAllBtn) {
          hubTabAllBtn.addEventListener('click', () => {
            setHubTabActive(hubTabAllBtn);
            if (img2vidSection) img2vidSection.classList.remove('img2vid-hidden');
            if (hubGuideBox) hubGuideBox.innerHTML = defaultGuideHtml;
          });
        }

        if (hubTabImg2VidBtn) {
          hubTabImg2VidBtn.addEventListener('click', () => {
            setHubTabActive(hubTabImg2VidBtn);
            if (img2vidSection) {
              img2vidSection.classList.remove('img2vid-hidden');
              img2vidSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          });
        }

        if (hubTabGuideBtn) {
          hubTabGuideBtn.addEventListener('click', () => {
            setHubTabActive(hubTabGuideBtn);
            if (hubGuideBox) {
              hubGuideBox.innerHTML =
                '<strong>ملاحظة الدمج:</strong> جميع عناصر وتبويبات وأدوات <strong>تحويل صور إلى فيديوهات</strong> تعمل مباشرة داخل المتصفح، ويمكن إرسال الفيديو الناتج إلى <strong>دفتر الملاحظات</strong> أو نشره في <strong>مشاركة مشاريع</strong>.';
            }
          });
        }

        // 2. عناصر ومكونات وحدة تحويل الصور إلى فيديو المتقدمة
        const dropzone = document.getElementById('i2vDropzone');
        const fileInput = document.getElementById('i2vFileInput');
        const slideListEl = document.getElementById('i2vSlideList');
        const sampleBtn = document.getElementById('i2vSampleBtn');
        const clearBtn = document.getElementById('i2vClearBtn');
        const durationInput = document.getElementById('i2vDuration');
        const motionSelect = document.getElementById('i2vMotion');
        const transitionSelect = document.getElementById('i2vTransition');
        const transitionDurInput = document.getElementById('i2vTransitionDur');
        const ratioSelect = document.getElementById('i2vRatio');
        const qualitySelect = document.getElementById('i2vQuality');
        const fpsSelect = document.getElementById('i2vFps');
        const filterSelect = document.getElementById('i2vFilter');
        const brightnessInput = document.getElementById('i2vBrightness');
        const contrastInput = document.getElementById('i2vContrast');
        const captionPosSelect = document.getElementById('i2vCaptionPos');
        const captionSizeSelect = document.getElementById('i2vCaptionSize');
        const captionColorInput = document.getElementById('i2vCaptionColor');
        const captionBgInput = document.getElementById('i2vCaptionBgOpacity');
        const introTitleInput = document.getElementById('i2vIntroTitle');
        const introSecSelect = document.getElementById('i2vIntroSec');
        const audioVolumeInput = document.getElementById('i2vAudioVolume');
        const audioOffsetInput = document.getElementById('i2vAudioOffset');
        const audioFadeChk = document.getElementById('i2vAudioFade');
        const watermarkChk = document.getElementById('i2vWatermark');
        const captionInput = document.getElementById('i2vCaption');
        const audioInput = document.getElementById('i2vAudioInput');
        const previewBtn = document.getElementById('i2vPreviewBtn');
        const generateBtn = document.getElementById('i2vGenerateBtn');
        const stopBtn = document.getElementById('i2vStopBtn');
        const clearVideoBtn = document.getElementById('i2vClearVideoBtn');
        const progressBar = document.getElementById('i2vProgressBar');
        const statusEl = document.getElementById('i2vStatus');
        const canvas = document.getElementById('i2vCanvas');
        const resultBox = document.getElementById('i2vResultBox');
        const resultVideo = document.getElementById('i2vResultVideo');
        const downloadLink = document.getElementById('i2vDownloadLink');
        const sendToNoteBtn = document.getElementById('i2vSendToNoteBtn');
        const publishProjectBtn = document.getElementById('i2vPublishProjectBtn');
        const slideCountBadge = document.getElementById('i2vSlideCountBadge');
        const totalDurationBadge = document.getElementById('i2vTotalDurationBadge');
        const slideRailBadge = document.getElementById('i2vSlideRailBadge');
        const emptyOverlay = document.getElementById('i2vEmptyOverlay');
        const drawerBackdrop = document.getElementById('i2vDrawerBackdrop');
        const drawerEl = document.getElementById('i2vDrawer');
        const drawerTitleEl = document.getElementById('i2vDrawerTitle');
        const drawerCloseBtn = document.getElementById('i2vDrawerCloseBtn');
        const drawerRailBtns = Array.from(document.querySelectorAll('#subtab-img2vid .i2v-rail-btn[data-i2v-drawer]'));
        const drawerPanes = Array.from(document.querySelectorAll('#subtab-img2vid .i2v-drawer-pane[data-i2v-pane]'));

        const DRAWER_TITLES = {
          images: 'الصور والشرائح',
          text: 'النصوص والمقدمة',
          style: 'الألوان والحركة والأبعاد',
          audio: 'الصوت والموسيقى'
        };
        let activeDrawerKey = null;

        function closeI2vDrawer() {
          activeDrawerKey = null;
          if (drawerEl) drawerEl.classList.add('hidden');
          if (drawerBackdrop) {
            drawerBackdrop.classList.remove('is-open');
            drawerBackdrop.setAttribute('aria-hidden', 'true');
          }
          drawerRailBtns.forEach((btn) => {
            btn.classList.remove('is-active');
            btn.setAttribute('aria-expanded', 'false');
          });
        }

        function openI2vDrawer(paneKey) {
          if (!paneKey || !drawerEl) return;
          if (activeDrawerKey === paneKey) {
            closeI2vDrawer();
            return;
          }
          activeDrawerKey = paneKey;
          drawerEl.classList.remove('hidden');
          if (drawerBackdrop) {
            drawerBackdrop.classList.add('is-open');
            drawerBackdrop.setAttribute('aria-hidden', 'false');
          }
          if (drawerTitleEl && DRAWER_TITLES[paneKey]) {
            drawerTitleEl.textContent = DRAWER_TITLES[paneKey];
          }
          drawerPanes.forEach((pane) => {
            pane.classList.toggle('hidden', pane.dataset.i2vPane !== paneKey);
          });
          drawerRailBtns.forEach((btn) => {
            const isActive = btn.dataset.i2vDrawer === paneKey;
            btn.classList.toggle('is-active', isActive);
            btn.setAttribute('aria-expanded', isActive ? 'true' : 'false');
          });
        }

        drawerRailBtns.forEach((btn) => {
          btn.addEventListener('click', () => {
            openI2vDrawer(btn.dataset.i2vDrawer);
          });
        });
        if (emptyOverlay) {
          emptyOverlay.addEventListener('click', () => openI2vDrawer('images'));
        }
        if (drawerCloseBtn) {
          drawerCloseBtn.addEventListener('click', closeI2vDrawer);
        }
        if (drawerBackdrop) {
          drawerBackdrop.addEventListener('click', closeI2vDrawer);
        }

        if (!canvas || !slideListEl) return;
        const ctx = canvas.getContext('2d');
        window.__img2vidStudioReady = true;

        // slide: { id, name, img, objectUrl, duration (null|number), motion ('global'|...), caption (''), fit ('cover'|'containBlur') }
        let slides = [];
        let selectedPreviewIndex = 0;
        let isRunning = false;
        let cancelFlag = false;
        let activeAnimFrame = null;
        let activeRecorder = null;
        let activeAudioCtx = null;
        let activeAudioSource = null;
        let currentGeneratedBlob = null;
        let currentGeneratedUrl = null;
        let draggedSlideIndex = null;

        const progressWrap = document.getElementById('i2vProgressWrap');
        const progressStageEl = document.getElementById('i2vProgressStage');
        const progressPctEl = document.getElementById('i2vProgressPercent');

        function syncEmptyOverlay() {
          if (!emptyOverlay) return;
          const hasResult = !!(resultBox && resultBox.classList.contains('active'));
          const shouldHide = slides.length > 0 || hasResult;
          emptyOverlay.classList.toggle('hidden', shouldHide);
        }

        function setStatus(msg) {
          if (statusEl) statusEl.textContent = msg;
        }

        function setProgress(pct, stageText, processing) {
          const clamped = Math.max(0, Math.min(100, pct));
          const rounded = Math.round(clamped);
          if (progressBar) progressBar.style.width = `${clamped}%`;
          if (progressPctEl) progressPctEl.textContent = `${rounded}%`;
          if (progressStageEl && stageText) progressStageEl.textContent = stageText;
          if (progressWrap) {
            progressWrap.setAttribute('aria-valuenow', String(rounded));
            if (stageText) progressWrap.setAttribute('aria-valuetext', `${stageText} (${rounded}%)`);
            if (typeof processing === 'boolean') {
              progressWrap.classList.toggle('is-processing', processing);
            } else {
              progressWrap.classList.toggle('is-processing', clamped > 0 && clamped < 100 && isRunning);
            }
          }
        }

        function parseLocaleDecimal(raw, fallback) {
          if (window.Img2VidUtils && typeof window.Img2VidUtils.parseLocaleNumber === 'function') {
            return window.Img2VidUtils.parseLocaleNumber(raw, fallback);
          }
          let s = String(raw == null ? '' : raw).trim();
          if (!s) return fallback;
          s = s.replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660));
          s = s.replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0));
          s = s.replace(/[\u2212\u2013]/g, '-').replace(/[\u066B\u060C,]/g, '.').replace(/\s+/g, '');
          if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return fallback;
          const n = Number(s);
          return Number.isFinite(n) ? n : fallback;
        }

        function formatVideoProgress(stage, pct, currentSlide, totalSlides) {
          if (window.Img2VidUtils && typeof window.Img2VidUtils.formatVideoProgressState === 'function') {
            return window.Img2VidUtils.formatVideoProgressState({ stage, pct, currentSlide, totalSlides });
          }
          return { pct: Math.round(pct), stageText: stage || 'جاري المعالجة...' };
        }

        function getGlobalSlideDurationSec() {
          const val = parseLocaleDecimal(durationInput ? durationInput.value : '2.5', NaN);
          if (!Number.isFinite(val)) return 2.5;
          return Math.max(1, Math.min(20, val));
        }

        function getEffectiveSlideDurationSec(slide) {
          if (slide && slide.duration != null) {
            const parsed = parseLocaleDecimal(slide.duration, NaN);
            if (Number.isFinite(parsed) && parsed >= 1) {
              return Math.max(1, Math.min(20, parsed));
            }
          }
          return getGlobalSlideDurationSec();
        }

        function getIntroDurationSec() {
          const hasTitle = !!(introTitleInput && introTitleInput.value.trim());
          const sec = parseLocaleDecimal(introSecSelect ? introSecSelect.value : '0', 0) || 0;
          return hasTitle && sec > 0 ? Math.max(0, Math.min(5, sec)) : 0;
        }

        function getTransitionDurationSec(slideDurSec) {
          const style = transitionSelect ? transitionSelect.value : 'crossfade';
          if (style === 'none') return 0;
          const parsed = parseLocaleDecimal(transitionDurInput ? transitionDurInput.value : '0.5', 0.5);
          const raw = Number.isFinite(parsed) ? parsed : 0.5;
          return Math.max(0.15, Math.min(raw, slideDurSec * 0.45, 1.5));
        }

        function getTotalDurationSec() {
          const slidesTotal = slides.reduce((sum, s) => sum + getEffectiveSlideDurationSec(s), 0);
          return slidesTotal + (slides.length ? getIntroDurationSec() : 0);
        }

        function updateSummaryBadges() {
          const est = (window.Img2VidUtils && typeof window.Img2VidUtils.computeImg2VidEstimate === 'function')
            ? window.Img2VidUtils.computeImg2VidEstimate({
                slideCount: slides.length,
                perSlideSec: getGlobalSlideDurationSec(),
                slideDurations: slides.map((s) => s && s.duration),
                introTitle: introTitleInput ? introTitleInput.value : '',
                introSec: introSecSelect ? introSecSelect.value : 0
              })
            : {
                count: slides.length,
                formattedDuration: getTotalDurationSec().toFixed(1)
              };
          if (slideCountBadge) slideCountBadge.textContent = `عدد الصور: ${est.count}`;
          if (totalDurationBadge) totalDurationBadge.textContent = `${est.formattedDuration} ث`;
          if (slideRailBadge) {
            slideRailBadge.textContent = String(est.count);
            slideRailBadge.classList.toggle('hidden', est.count <= 0);
          }
        }

        function getQualityPreset() {
          const q = qualitySelect ? qualitySelect.value : 'standard';
          if (q === 'high') return { scale: 1.5, bps: 5000000 };
          if (q === 'light') return { scale: 0.75, bps: 1200000 };
          return { scale: 1, bps: 2500000 };
        }

        function updateCanvasDimensions() {
          const ratio = ratioSelect ? ratioSelect.value : '16:9';
          const q = getQualityPreset();
          let baseW = 1280;
          let baseH = 720;
          if (ratio === '1:1') {
            baseW = 720;
            baseH = 720;
          } else if (ratio === '9:16') {
            baseW = 720;
            baseH = 1280;
          }
          canvas.width = Math.round(baseW * q.scale);
          canvas.height = Math.round(baseH * q.scale);
          renderPreviewStill();
        }

        function buildCanvasFilterString() {
          const preset = filterSelect ? filterSelect.value : 'none';
          const br = brightnessInput ? Number(brightnessInput.value) || 100 : 100;
          const ct = contrastInput ? Number(contrastInput.value) || 100 : 100;
          const parts = [`brightness(${br}%)`, `contrast(${ct}%)`];
          if (preset === 'vivid') parts.push('saturate(145%)');
          else if (preset === 'warm') parts.push('sepia(28%) saturate(125%)');
          else if (preset === 'cool') parts.push('hue-rotate(15deg) saturate(110%)');
          else if (preset === 'vintage') parts.push('sepia(55%) contrast(92%)');
          else if (preset === 'bw') parts.push('grayscale(100%)');
          return parts.join(' ');
        }

        function drawIdleCanvas() {
          ctx.save();
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.restore();
        }

        function drawImageLayer(slide, progress, motionType, offsetXShift = 0, offsetYShift = 0, alpha = 1, extraScale = 1) {
          if (!slide || !slide.img) return;
          const img = slide.img;
          const cw = canvas.width;
          const ch = canvas.height;
          const iw = img.naturalWidth || img.width || cw;
          const ih = img.naturalHeight || img.height || ch;
          const fitMode = slide.fit || 'cover';
          const p = Math.max(0, Math.min(1, progress));

          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.filter = buildCanvasFilterString();

          if (fitMode === 'containBlur') {
            const bgScale = Math.max(cw / iw, ch / ih) * 1.12;
            const bgW = iw * bgScale;
            const bgH = ih * bgScale;
            ctx.save();
            ctx.filter = `${buildCanvasFilterString()} blur(18px) brightness(55%)`;
            ctx.drawImage(img, (cw - bgW) / 2 + offsetXShift, (ch - bgH) / 2 + offsetYShift, bgW, bgH);
            ctx.restore();
          }

          const baseScale = fitMode === 'containBlur'
            ? Math.min(cw / iw, ch / ih)
            : Math.max(cw / iw, ch / ih);

          let scale = baseScale;
          let offsetX = 0;
          let offsetY = 0;

          if (motionType === 'zoomIn') {
            scale = baseScale * (1 + 0.12 * p);
          } else if (motionType === 'zoomOut') {
            scale = baseScale * (1.12 - 0.12 * p);
          } else if (motionType === 'panRight') {
            scale = baseScale * 1.1;
            offsetX = (p - 0.5) * cw * 0.08;
          } else if (motionType === 'panLeft') {
            scale = baseScale * 1.1;
            offsetX = (0.5 - p) * cw * 0.08;
          } else if (motionType === 'kenBurns') {
            scale = baseScale * (1.02 + 0.14 * p);
            offsetX = (p - 0.5) * cw * 0.06;
            offsetY = (0.5 - p) * ch * 0.05;
          }

          scale *= extraScale;
          const drawW = iw * scale;
          const drawH = ih * scale;
          const dx = (cw - drawW) / 2 + offsetX + offsetXShift;
          const dy = (ch - drawH) / 2 + offsetY + offsetYShift;
          ctx.drawImage(img, dx, dy, drawW, drawH);
          ctx.restore();
        }

        function drawCaptionOverlay(captionText, alpha = 1) {
          const clean = (captionText || '').trim();
          const cw = canvas.width;
          const ch = canvas.height;

          ctx.save();
          if (clean) {
            const sizePreset = captionSizeSelect ? captionSizeSelect.value : 'md';
            const sizeMul = sizePreset === 'lg' ? 0.033 : sizePreset === 'sm' ? 0.019 : 0.025;
            const fontSize = Math.max(16, Math.round(cw * sizeMul));
            const barH = Math.max(fontSize + 28, Math.round(ch * 0.09));
            const pos = captionPosSelect ? captionPosSelect.value : 'bottom';
            const barY = pos === 'top' ? 0 : pos === 'center' ? Math.round((ch - barH) / 2) : ch - barH;
            const bgOp = (captionBgInput ? Number(captionBgInput.value) : 72) / 100;
            const txtColor = captionColorInput ? captionColorInput.value : '#ffffff';

            if (bgOp > 0.01) {
              ctx.globalAlpha = alpha * bgOp;
              ctx.fillStyle = '#020617';
              ctx.fillRect(0, barY, cw, barH);
            }
            ctx.globalAlpha = alpha;
            ctx.fillStyle = txtColor;
            ctx.font = `bold ${fontSize}px Tahoma, Arial, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = 'rgba(0,0,0,0.65)';
            ctx.shadowBlur = 6;
            ctx.fillText(clean, cw / 2, barY + barH / 2, cw - 48);
          }

          if (watermarkChk && watermarkChk.checked) {
            const author = (window.currentUser && window.currentUser.username) || 'مرساة طالب';
            ctx.globalAlpha = alpha * 0.65;
            ctx.fillStyle = '#e2e8f0';
            ctx.font = `bold ${Math.max(12, Math.round(cw * 0.015))}px Tahoma, Arial, sans-serif`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(`🎬 ${author}`, 18, 16);
          }
          ctx.restore();
        }

        function drawIntroFrame(titleText, progress) {
          const cw = canvas.width;
          const ch = canvas.height;
          ctx.save();
          const grad = ctx.createLinearGradient(0, 0, cw, ch);
          grad.addColorStop(0, '#0f172a');
          grad.addColorStop(0.5, '#1e3a8a');
          grad.addColorStop(1, '#020617');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, cw, ch);

          const fade = progress < 0.2 ? progress / 0.2 : progress > 0.8 ? (1 - progress) / 0.2 : 1;
          ctx.globalAlpha = Math.max(0, Math.min(1, fade));
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.max(26, Math.round(cw * 0.045))}px Tahoma, Arial, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(titleText, cw / 2, ch / 2 - 14, cw - 80);

          ctx.fillStyle = '#38bdf8';
          ctx.font = `${Math.max(16, Math.round(cw * 0.02))}px Tahoma, Arial, sans-serif`;
          const author = (window.currentUser && window.currentUser.username) || 'مرساة طالب';
          ctx.fillText(author, cw / 2, ch / 2 + 40, cw - 80);
          ctx.restore();
        }

        function drawSlideComposite(slide, progress, prevSlide, transProgress) {
          const cw = canvas.width;
          const ch = canvas.height;
          ctx.save();
          ctx.fillStyle = '#020617';
          ctx.fillRect(0, 0, cw, ch);

          const globalMotion = motionSelect ? motionSelect.value : 'zoomIn';
          const motionType = (slide.motion && slide.motion !== 'global') ? slide.motion : globalMotion;
          const transStyle = transitionSelect ? transitionSelect.value : 'crossfade';

          if (!prevSlide || transProgress >= 1 || transStyle === 'none') {
            drawImageLayer(slide, progress, motionType, 0, 0, 1, 1);
          } else {
            const tp = Math.max(0, Math.min(1, transProgress));
            const prevMotion = (prevSlide.motion && prevSlide.motion !== 'global') ? prevSlide.motion : globalMotion;
            if (transStyle === 'fadeBlack') {
              if (tp < 0.5) {
                drawImageLayer(prevSlide, 1, prevMotion, 0, 0, 1 - tp * 2, 1);
              } else {
                drawImageLayer(slide, progress, motionType, 0, 0, (tp - 0.5) * 2, 1);
              }
            } else if (transStyle === 'slideLeft') {
              drawImageLayer(prevSlide, 1, prevMotion, -cw * tp, 0, 1, 1);
              drawImageLayer(slide, progress, motionType, cw * (1 - tp), 0, 1, 1);
            } else if (transStyle === 'slideUp') {
              drawImageLayer(prevSlide, 1, prevMotion, 0, -ch * tp, 1, 1);
              drawImageLayer(slide, progress, motionType, 0, ch * (1 - tp), 1, 1);
            } else if (transStyle === 'zoomThrough') {
              drawImageLayer(prevSlide, 1, prevMotion, 0, 0, 1 - tp, 1 + 0.18 * tp);
              drawImageLayer(slide, progress, motionType, 0, 0, tp, 0.92 + 0.08 * tp);
            } else {
              // crossfade
              drawImageLayer(prevSlide, 1, prevMotion, 0, 0, 1 - tp, 1);
              drawImageLayer(slide, progress, motionType, 0, 0, tp, 1);
            }
          }

          const cap = (slide.caption && slide.caption.trim())
            ? slide.caption.trim()
            : (captionInput ? captionInput.value : '');
          drawCaptionOverlay(cap, 1);
          ctx.restore();
        }

        function renderPreviewStill() {
          syncEmptyOverlay();
          if (isRunning) return;
          if (!slides.length) {
            drawIdleCanvas();
            return;
          }
          const idx = Math.max(0, Math.min(slides.length - 1, selectedPreviewIndex));
          drawSlideComposite(slides[idx], 0.35, null, 1);
        }

        function revokeSlideUrl(slide) {
          if (slide && slide.objectUrl && slide.objectUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(slide.objectUrl); } catch (_) {}
          }
        }

        function clearGeneratedVideoResult() {
          if (currentGeneratedUrl) {
            try { URL.revokeObjectURL(currentGeneratedUrl); } catch (_) {}
            currentGeneratedUrl = null;
          }
          currentGeneratedBlob = null;
          if (resultVideo) {
            resultVideo.pause();
            resultVideo.removeAttribute('src');
            resultVideo.load();
          }
          if (downloadLink) downloadLink.removeAttribute('href');
          if (resultBox) resultBox.classList.remove('active');
          syncEmptyOverlay();
        }

        function moveSlide(fromIdx, toIdx) {
          if (fromIdx === toIdx) return;
          if (fromIdx < 0 || fromIdx >= slides.length || toIdx < 0 || toIdx >= slides.length) return;
          const [moved] = slides.splice(fromIdx, 1);
          slides.splice(toIdx, 0, moved);
          selectedPreviewIndex = toIdx;
          renderSlides();
          renderPreviewStill();
        }

        function duplicateSlide(idx) {
          const src = slides[idx];
          if (!src) return;
          const copy = Object.assign({}, src, {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: src.name + ' (نسخة)',
            // Keep url non-blob or duplicate safely without revoking original twice
            objectUrl: src.objectUrl && !src.objectUrl.startsWith('blob:') ? src.objectUrl : src.img.src,
            isDuplicateRef: true
          });
          slides.splice(idx + 1, 0, copy);
          selectedPreviewIndex = idx + 1;
          renderSlides();
          renderPreviewStill();
        }

        function renderSlides() {
          updateSummaryBadges();
          syncEmptyOverlay();
          if (!slides.length) {
            slideListEl.innerHTML = '<div class="slide-sub" style="text-align:center; padding: 14px;">أضف صوراً للبدء.</div>';
            return;
          }

          slideListEl.innerHTML = '';
          slides.forEach((slide, idx) => {
            const item = document.createElement('div');
            item.className = 'slide-item' + (idx === selectedPreviewIndex ? ' active-slide' : '');
            item.draggable = true;
            item.dataset.index = String(idx);

            item.addEventListener('dragstart', (e) => {
              if (e.target && /^(INPUT|SELECT|BUTTON)$/i.test(e.target.tagName)) { e.preventDefault(); return; }
              draggedSlideIndex = idx;
              item.classList.add('dragging');
              if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(idx));
              }
            });

            item.addEventListener('dragend', () => {
              draggedSlideIndex = null;
              item.classList.remove('dragging');
              slideListEl.querySelectorAll('.slide-item').forEach((el) => el.classList.remove('drag-over-card'));
            });

            item.addEventListener('dragover', (e) => {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
              item.classList.add('drag-over-card');
            });

            item.addEventListener('dragleave', () => item.classList.remove('drag-over-card'));

            item.addEventListener('drop', (e) => {
              e.preventDefault();
              item.classList.remove('drag-over-card');
              let fromIdx = draggedSlideIndex;
              if (fromIdx === null && e.dataTransfer) {
                const parsed = parseInt(e.dataTransfer.getData('text/plain'), 10);
                if (!Number.isNaN(parsed)) fromIdx = parsed;
              }
              if (fromIdx !== null && fromIdx !== idx) moveSlide(fromIdx, idx);
              draggedSlideIndex = null;
            });

            const img = document.createElement('img');
            img.src = slide.objectUrl || slide.img.src;
            img.alt = slide.name;
            img.title = 'اضغط لمعاينة هذه الشريحة';
            img.style.cursor = 'pointer';
            img.onclick = () => {
              selectedPreviewIndex = idx;
              renderPreviewStill();
            };

            const title = document.createElement('div');
            title.className = 'slide-title';
            title.textContent = `${idx + 1}. ${slide.name}`;

            const meta = document.createElement('div');
            meta.className = 'slide-sub';
            meta.textContent = `${getEffectiveSlideDurationSec(slide)} ث · شريحة ${idx + 1}/${slides.length}`;

            // Per-slide controls (duration, caption, motion, fit mode)
            const perBox = document.createElement('div');
            perBox.className = 'i2v-slide-per-controls';

            const capInp = document.createElement('input');
            capInp.type = 'text';
            capInp.className = 'i2v-mini-input';
            capInp.maxLength = 70;
            capInp.placeholder = 'نص خاص لهذه الشريحة...';
            capInp.value = slide.caption || '';
            capInp.oninput = () => {
              slide.caption = capInp.value;
              selectedPreviewIndex = idx;
              renderPreviewStill();
            };

            const row1 = document.createElement('div');
            row1.className = 'i2v-mini-row';

            const durInp = document.createElement('input');
            durInp.type = 'text';
            durInp.inputMode = 'decimal';
            durInp.dir = 'ltr';
            durInp.className = 'i2v-mini-input';
            durInp.title = 'مدة مخصصة لهذه الشريحة (ثانية)';
            durInp.placeholder = `${getGlobalSlideDurationSec()} ث`;
            durInp.value = slide.duration != null ? String(slide.duration) : '';
            durInp.oninput = () => {
              const v = parseLocaleDecimal(durInp.value, NaN);
              slide.duration = (Number.isFinite(v) && v >= 1) ? Math.min(20, v) : null;
              meta.textContent = `${getEffectiveSlideDurationSec(slide)} ث · شريحة ${idx + 1}/${slides.length}`;
              updateSummaryBadges();
            };
            durInp.onblur = () => {
              const v = parseLocaleDecimal(durInp.value, NaN);
              if (Number.isFinite(v) && v >= 1) {
                const clamped = Math.min(20, v);
                slide.duration = clamped;
                durInp.value = String(clamped);
              } else if (!durInp.value.trim()) {
                slide.duration = null;
              }
            };

            const motSel = document.createElement('select');
            motSel.className = 'i2v-mini-select';
            motSel.title = 'حركة مخصصة للشريحة';
            [
              ['global', 'حركة عامة'],
              ['zoomIn', 'تكبير'],
              ['zoomOut', 'تصغير'],
              ['kenBurns', 'سينمائي'],
              ['panRight', 'يمين'],
              ['panLeft', 'يسار'],
              ['none', 'ثابت']
            ].forEach(([val, lbl]) => {
              const o = document.createElement('option');
              o.value = val;
              o.textContent = lbl;
              if ((slide.motion || 'global') === val) o.selected = true;
              motSel.appendChild(o);
            });
            motSel.onchange = () => {
              slide.motion = motSel.value;
              selectedPreviewIndex = idx;
              renderPreviewStill();
            };

            const fitSel = document.createElement('select');
            fitSel.className = 'i2v-mini-select';
            fitSel.title = 'ملاءمة الصورة';
            [
              ['cover', 'ملء'],
              ['containBlur', 'كامل+ضبابي']
            ].forEach(([val, lbl]) => {
              const o = document.createElement('option');
              o.value = val;
              o.textContent = lbl;
              if ((slide.fit || 'cover') === val) o.selected = true;
              fitSel.appendChild(o);
            });
            fitSel.onchange = () => {
              slide.fit = fitSel.value;
              selectedPreviewIndex = idx;
              renderPreviewStill();
            };

            row1.append(durInp, motSel, fitSel);
            perBox.append(capInp, row1);

            const actions = document.createElement('div');
            actions.className = 'slide-actions';

            const upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.className = 'icon-btn';
            upBtn.textContent = '↑';
            upBtn.title = 'نقل لأعلى';
            upBtn.disabled = idx === 0;
            upBtn.addEventListener('click', () => moveSlide(idx, idx - 1));

            const downBtn = document.createElement('button');
            downBtn.type = 'button';
            downBtn.className = 'icon-btn';
            downBtn.textContent = '↓';
            downBtn.title = 'نقل لأسفل';
            downBtn.disabled = idx === slides.length - 1;
            downBtn.addEventListener('click', () => moveSlide(idx, idx + 1));

            const dupBtn = document.createElement('button');
            dupBtn.type = 'button';
            dupBtn.className = 'icon-btn';
            dupBtn.textContent = '📋';
            dupBtn.title = 'تكرار الشريحة';
            dupBtn.addEventListener('click', () => duplicateSlide(idx));

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'icon-btn danger';
            delBtn.textContent = '✕';
            delBtn.title = 'حذف الصورة';
            delBtn.addEventListener('click', () => {
              const removed = slides.splice(idx, 1)[0];
              if (!removed.isDuplicateRef) revokeSlideUrl(removed);
              selectedPreviewIndex = Math.max(0, Math.min(selectedPreviewIndex, slides.length - 1));
              renderSlides();
              renderPreviewStill();
            });

            actions.append(upBtn, downBtn, dupBtn, delBtn);
            item.append(img, title, meta, perBox, actions);
            slideListEl.appendChild(item);
          });
        }

        function loadImageFromFile(file) {
          return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => resolve({
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: file.name,
              img,
              objectUrl: url,
              duration: null,
              motion: 'global',
              caption: '',
              fit: 'cover'
            });
            img.onerror = (err) => {
              try { URL.revokeObjectURL(url); } catch (_) {}
              reject(err);
            };
            img.src = url;
          });
        }

        async function handleFiles(fileList) {
          const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith('image/'));
          if (!files.length) {
            setStatus('يرجى اختيار ملفات صور صالحة (PNG, JPG, WEBP).');
            return;
          }
          setStatus('جاري تحميل الصور...');
          for (const file of files) {
            try {
              const slide = await loadImageFromFile(file);
              slides.push(slide);
            } catch (_) {
              setStatus(`تعذر قراءة الصورة: ${file.name}`);
            }
          }
          selectedPreviewIndex = Math.max(0, slides.length - files.length);
          renderSlides();
          renderPreviewStill();
          setStatus(`تمت إضافة ${files.length} صورة. الإجمالي: ${slides.length}.`);
        }

        function setControlsBusy(busy) {
          isRunning = busy;
          if (previewBtn) previewBtn.disabled = busy;
          if (generateBtn) {
            generateBtn.disabled = busy;
            generateBtn.classList.toggle('hidden', busy);
          }
          if (sampleBtn) sampleBtn.disabled = busy;
          if (clearBtn) clearBtn.disabled = busy;
          if (stopBtn) {
            stopBtn.disabled = !busy;
            stopBtn.classList.toggle('hidden', !busy);
          }
        }

        function stopActiveProcess() {
          cancelFlag = true;
          if (activeAnimFrame) {
            cancelAnimationFrame(activeAnimFrame);
            activeAnimFrame = null;
          }
          if (activeRecorder && activeRecorder.state !== 'inactive') {
            try { activeRecorder.stop(); } catch (_) {}
          }
          activeRecorder = null;
          if (activeAudioSource) {
            try { activeAudioSource.stop(); } catch (_) {}
            activeAudioSource = null;
          }
          if (activeAudioCtx && activeAudioCtx.state !== 'closed') {
            try { activeAudioCtx.close(); } catch (_) {}
            activeAudioCtx = null;
          }
          setControlsBusy(false);
          setProgress(0, 'تم إيقاف التشغيل', false);
          setStatus('تم إيقاف التشغيل.');
        }

        function playSequence(onProgress, onFinish) {
          const introSec = getIntroDurationSec();
          const introMs = introSec * 1000;
          const introTitle = introTitleInput ? introTitleInput.value.trim() : '';

          // Build timeline segments for each slide
          const timeline = [];
          let cursor = introMs;
          slides.forEach((slide, idx) => {
            const durMs = getEffectiveSlideDurationSec(slide) * 1000;
            timeline.push({ slide, idx, startMs: cursor, endMs: cursor + durMs, durMs });
            cursor += durMs;
          });
          const totalMs = cursor;
          const startTime = performance.now();

          function tick(now) {
            if (cancelFlag) return;
            const elapsed = now - startTime;
            if (elapsed >= totalMs) {
              const last = timeline[timeline.length - 1];
              if (last) drawSlideComposite(last.slide, 1, null, 1);
              if (onProgress) onProgress(100, slides.length, slides.length);
              if (onFinish) onFinish();
              return;
            }

            if (introMs > 0 && elapsed < introMs) {
              drawIntroFrame(introTitle, elapsed / introMs);
              if (onProgress) onProgress((elapsed / totalMs) * 100, 1, slides.length);
              activeAnimFrame = requestAnimationFrame(tick);
              return;
            }

            const seg = timeline.find((s) => elapsed >= s.startMs && elapsed < s.endMs) || timeline[timeline.length - 1];
            const slideElapsed = elapsed - seg.startMs;
            const slideProgress = slideElapsed / seg.durMs;
            const transMs = getTransitionDurationSec(seg.durMs / 1000) * 1000;
            let transProgress = 1;
            let prevSlide = null;
            if (seg.idx > 0 && transMs > 0 && slideElapsed < transMs) {
              transProgress = slideElapsed / transMs;
              prevSlide = timeline[seg.idx - 1].slide;
            }

            drawSlideComposite(seg.slide, slideProgress, prevSlide, transProgress);
            if (onProgress) onProgress((elapsed / totalMs) * 100, seg.idx + 1, slides.length);
            activeAnimFrame = requestAnimationFrame(tick);
          }

          activeAnimFrame = requestAnimationFrame(tick);
        }

        async function startPreview() {
          if (isRunning) return;
          if (!slides.length) {
            setStatus('أضف صوراً أولاً لبدء المعاينة.');
            openI2vDrawer('images');
            return;
          }
          closeI2vDrawer();
          cancelFlag = false;
          setControlsBusy(true);
          updateCanvasDimensions();
          setProgress(0, 'بدء المعاينة المباشرة...', true);

          playSequence(
            (pct, idx, total) => {
              const st = formatVideoProgress('preview', pct, idx, total);
              setProgress(pct, st.stageText, true);
              setStatus(st.ariaValueText);
            },
            () => {
              setControlsBusy(false);
              setProgress(100, 'اكتملت المعاينة المباشرة', false);
              setStatus('اكتملت المعاينة المباشرة.');
            }
          );
        }

        function pickSupportedMimeType(hasAudio) {
          if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
          const candidates = hasAudio
            ? [
                'video/webm;codecs=vp8,opus',
                'video/webm;codecs=vp9,opus',
                'video/webm',
                'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
                'video/mp4'
              ]
            : [
                'video/webm;codecs=vp8',
                'video/webm;codecs=vp9',
                'video/webm',
                'video/mp4;codecs=avc1.42E01E',
                'video/mp4'
              ];
          for (const mime of candidates) {
            try { if (MediaRecorder.isTypeSupported(mime)) return mime; } catch (_) {}
          }
          return '';
        }

        function getFileExtensionForMime(mime) {
          if (mime && mime.includes('mp4')) return 'mp4';
          return 'webm';
        }

        async function prepareAudioTrack(audioCtx, destNode, totalVideoSec) {
          const file = audioInput && audioInput.files && audioInput.files[0];
          if (!file) return null;
          try {
            const arrayBuf = await file.arrayBuffer();
            const decoded = await audioCtx.decodeAudioData(arrayBuf);
            const src = audioCtx.createBufferSource();
            src.buffer = decoded;
            src.loop = true;

            const gainNode = audioCtx.createGain();
            const targetVol = Math.max(0, Math.min(1, (audioVolumeInput ? Number(audioVolumeInput.value) : 85) / 100));
            const useFade = !!(audioFadeChk && audioFadeChk.checked);
            const now = audioCtx.currentTime;

            if (useFade && totalVideoSec > 1.5) {
              gainNode.gain.setValueAtTime(0.01, now);
              gainNode.gain.linearRampToValueAtTime(targetVol, now + 0.8);
              gainNode.gain.setValueAtTime(targetVol, Math.max(now + 0.8, now + totalVideoSec - 1.0));
              gainNode.gain.linearRampToValueAtTime(0.01, now + totalVideoSec);
            } else {
              gainNode.gain.setValueAtTime(targetVol, now);
            }

            src.connect(gainNode);
            gainNode.connect(destNode);
            const parsedOff = parseLocaleDecimal(audioOffsetInput ? audioOffsetInput.value : 0, 0);
            const offset = Math.max(0, Math.min(decoded.duration ? Math.max(0, decoded.duration - 0.5) : 0, Number.isFinite(parsedOff) ? parsedOff : 0));
            src.start(0, offset);
            return src;
          } catch (_) {
            setStatus('تعذر قراءة الملف الصوتي؛ سيتم توليد الفيديو بدون صوت.');
            return null;
          }
        }

        async function startGenerateVideo() {
          if (isRunning) return;
          if (!slides.length) {
            const msg = 'أضف صوراً أولاً لبدء توليد الفيديو.';
            setStatus(msg);
            openI2vDrawer('images');
            if (typeof window.showToast === 'function') window.showToast(msg, true);
            return;
          }
          if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
            const msg = 'متصفحك لا يدعم تسجيل الفيديو المباشر (MediaRecorder). جرّب Chrome أو Edge حديث.';
            setStatus(msg);
            if (typeof window.showToast === 'function') window.showToast(msg, true);
            return;
          }

          closeI2vDrawer();
          cancelFlag = false;
          setControlsBusy(true);
          updateCanvasDimensions();
          clearGeneratedVideoResult();
          const prepState = formatVideoProgress('preparing', 8, 1, slides.length);
          setProgress(8, prepState.stageText, true);
          setStatus(prepState.ariaValueText);

          try {
            const fps = parseInt(fpsSelect ? fpsSelect.value : '30', 10) || 30;
            const qPreset = getQualityPreset();
            const totalVideoSec = getTotalDurationSec();
            const canvasStream = canvas.captureStream(fps);
            const combinedTracks = [...canvasStream.getVideoTracks()];

            const hasAudioFile = !!(audioInput && audioInput.files && audioInput.files[0]);
            if (hasAudioFile && (window.AudioContext || window.webkitAudioContext)) {
              setProgress(12, 'جاري مزج المسار الصوتي مع الفيديو...', true);
              const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
              activeAudioCtx = new AudioCtxClass();
              const dest = activeAudioCtx.createMediaStreamDestination();
              activeAudioSource = await prepareAudioTrack(activeAudioCtx, dest, totalVideoSec);
              if (activeAudioSource) {
                dest.stream.getAudioTracks().forEach((t) => combinedTracks.push(t));
              }
            }

            const introSec = getIntroDurationSec();
            if (introSec > 0) drawIntroFrame(introTitleInput.value.trim(), 0.5);
            else drawSlideComposite(slides[0], 0, null, 1);

            const hasAudioTrack = combinedTracks.some((t) => t.kind === 'audio');
            const finalStream = new MediaStream(combinedTracks);
            const mimeType = pickSupportedMimeType(hasAudioTrack);
            const chunks = [];
            let effectiveMime = mimeType;

            const recOpts = { videoBitsPerSecond: qPreset.bps };
            if (mimeType) recOpts.mimeType = mimeType;

            try {
              activeRecorder = new MediaRecorder(finalStream, recOpts);
              effectiveMime = activeRecorder.mimeType || mimeType || 'video/webm';
            } catch (_) {
              activeRecorder = mimeType ? new MediaRecorder(finalStream, { mimeType }) : new MediaRecorder(finalStream);
              effectiveMime = activeRecorder.mimeType || mimeType || 'video/webm';
            }

            activeRecorder.ondataavailable = (e) => {
              if (e.data && e.data.size > 0) chunks.push(e.data);
            };

            activeRecorder.onstop = () => {
              if (activeAudioSource) {
                try { activeAudioSource.stop(); } catch (_) {}
                activeAudioSource = null;
              }
              if (activeAudioCtx && activeAudioCtx.state !== 'closed') {
                try { activeAudioCtx.close(); } catch (_) {}
                activeAudioCtx = null;
              }
              setControlsBusy(false);

              if (cancelFlag || !chunks.length) {
                setProgress(0, 'تم الإيقاف', false);
                setStatus('لم يتم حفظ فيديو مكتمل.');
                return;
              }

              const baseMime = (effectiveMime && effectiveMime.includes('mp4')) ? 'video/mp4' : 'video/webm';
              const blob = new Blob(chunks, { type: baseMime });
              currentGeneratedBlob = blob;
              const url = URL.createObjectURL(blob);
              currentGeneratedUrl = url;

              if (resultVideo) {
                resultVideo.pause();
                resultVideo.muted = false;
                resultVideo.src = url;
                resultVideo.load();
                resultVideo.onloadedmetadata = () => {
                  try {
                    if (resultVideo.duration === Infinity || Number.isNaN(resultVideo.duration)) {
                      resultVideo.currentTime = 1e101;
                      resultVideo.ontimeupdate = () => {
                        resultVideo.ontimeupdate = null;
                        resultVideo.currentTime = 0;
                      };
                    } else {
                      resultVideo.currentTime = 0;
                    }
                  } catch (_) {}
                };
              }
              const ext = getFileExtensionForMime(baseMime);
              if (downloadLink) {
                downloadLink.href = url;
                downloadLink.download = `student-project-video-${Date.now()}.${ext}`;
              }
              if (resultBox) {
                resultBox.classList.add('active');
                try { resultBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) {}
              }
              syncEmptyOverlay();
              const doneState = formatVideoProgress('done', 100, slides.length, slides.length);
              setProgress(100, doneState.stageText, false);
              const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
              setStatus(`تم توليد الفيديو بنجاح (${sizeMb} MB).`);
            };

            activeRecorder.start(250);

            playSequence(
              (pct, idx, total) => {
                const scaledPct = Math.min(95, 14 + pct * 0.81);
                const st = formatVideoProgress('rendering', scaledPct, idx, total);
                setProgress(scaledPct, st.stageText, true);
                setStatus(st.ariaValueText);
              },
              () => {
                const finState = formatVideoProgress('finalizing', 97, slides.length, slides.length);
                setProgress(97, finState.stageText, true);
                setStatus(finState.ariaValueText);
                setTimeout(() => {
                  if (activeRecorder && activeRecorder.state !== 'inactive') {
                    try {
                      if (typeof activeRecorder.requestData === 'function') activeRecorder.requestData();
                      activeRecorder.stop();
                    } catch (_) {}
                  }
                }, 450);
              }
            );
          } catch (err) {
            stopActiveProcess();
            const reason = (err && err.message) ? ` (${err.message})` : '';
            const errMsg = `تعذر بدء توليد الفيديو في هذا المتصفح${reason}.`;
            setProgress(0, 'تعذر توليد الفيديو', false);
            setStatus(errMsg);
            if (typeof window.showToast === 'function') window.showToast(errMsg, true);
          }
        }

        function getVideoShareSummaryText() {
          const cap = (captionInput && captionInput.value.trim()) || (introTitleInput && introTitleInput.value.trim()) || 'فيديو مشروع طلابي من صور';
          const count = slides.length;
          const totalSec = getTotalDurationSec().toFixed(1);
          const motionLabel = motionSelect ? motionSelect.options[motionSelect.selectedIndex].text : '';
          const transLabel = transitionSelect ? transitionSelect.options[transitionSelect.selectedIndex].text : '';
          const ratioLabel = ratioSelect ? ratioSelect.value : '16:9';
          return [
            `🎬 ${cap}`,
            `• عدد الشرائح: ${count} صورة`,
            `• المدة الإجمالية: ${totalSec} ثانية`,
            `• الحركة: ${motionLabel} · الانتقال: ${transLabel}`,
            `• الأبعاد: ${ratioLabel}`,
            `• اسم الملف: ${downloadLink && downloadLink.download ? downloadLink.download : 'project-video.webm'}`
          ].join('\n');
        }

        if (sendToNoteBtn) {
          sendToNoteBtn.addEventListener('click', () => {
            if (!currentGeneratedBlob) {
              setStatus('ولّد الفيديو أولاً ليتم إرساله إلى دفتر الملاحظات.');
              return;
            }
            const summary = getVideoShareSummaryText();
            if (typeof window.appendToActiveNote === 'function') {
              window.appendToActiveNote(summary, 'تم إرسال ملخص الفيديو إلى دفتر الملاحظات 📝');
              setStatus('تم إرسال تفاصيل الفيديو إلى دفتر الملاحظات.');
            }
          });
        }

        function blobToDataUrl(blob) {
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('تعذر قراءة ملف الفيديو محلياً'));
            reader.readAsDataURL(blob);
          });
        }

        async function uploadVideoCoverSlide(slide, staticBlocked) {
          if (!slide || !slide.img || staticBlocked) return null;
          const cvs = document.createElement('canvas');
          const natW = slide.img.naturalWidth || slide.img.width || 640;
          const natH = slide.img.naturalHeight || slide.img.height || 480;
          const w = Math.min(960, natW);
          const h = Math.round(natH * (w / Math.max(1, natW)));
          cvs.width = Math.max(1, w);
          cvs.height = Math.max(1, h);
          cvs.getContext('2d').drawImage(slide.img, 0, 0, cvs.width, cvs.height);
          const dataUrl = cvs.toDataURL('image/jpeg', 0.82);
          const b64 = dataUrl.split(',')[1] || '';
          if (!b64) return null;

          if (window.ImageServer && typeof window.ImageServer.uploadBase64 === 'function') {
            const up = await window.ImageServer.uploadBase64('image/jpeg', b64, { scope: 'projects', name: 'video-cover.jpg' });
            if (up && up.id) return { kind: 'id', id: up.id };
          } else {
            const apiUrl = (window.VoiceComms && window.VoiceComms.apiUrl) ? window.VoiceComms.apiUrl('/api/images') : '/api/images';
            const headers = (typeof window.getAuthHeaders === 'function')
              ? await window.getAuthHeaders({ 'Content-Type': 'application/json' })
              : { 'Content-Type': 'application/json' };
            const res = await fetch(apiUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify({ mime: 'image/jpeg', dataBase64: b64, scope: 'projects' })
            });
            const up = await res.json().catch(() => ({}));
            if (res.ok && up.id) return { kind: 'id', id: up.id };
          }
          return null;
        }

        async function uploadGeneratedVideoToBackend(blob, staticBlocked) {
          if (!blob || staticBlocked) return null;
          if (window.ImageServer && typeof window.ImageServer.uploadVideoBlob === 'function') {
            const up = await window.ImageServer.uploadVideoBlob(blob, { scope: 'projects' });
            if (up && up.id) {
              return {
                kind: 'id',
                id: up.id,
                url: up.fullUrl || up.url || `/api/videos/${up.id}`,
                src: up.fullUrl || up.url || `/api/videos/${up.id}`,
                mime: up.mime || (blob.type || 'video/webm').split(';')[0].trim()
              };
            }
          }
          const baseMime = (blob.type || 'video/webm').toLowerCase().split(';')[0].trim();
          const apiUrl = (window.ImageServer && typeof window.ImageServer.apiUrl === 'function')
            ? window.ImageServer.apiUrl('/api/videos?scope=projects')
            : '/api/videos?scope=projects';
          const headers = (typeof window.getAuthHeaders === 'function')
            ? await window.getAuthHeaders({ 'Content-Type': baseMime })
            : { 'Content-Type': baseMime };
          const res = await fetch(apiUrl, {
            method: 'POST',
            headers,
            body: blob
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.id) {
            throw new Error(data.error || 'تعذر رفع ملف الفيديو إلى الخادم');
          }
          const fullUrl = (window.ImageServer && typeof window.ImageServer.resolveVideoUrl === 'function')
            ? window.ImageServer.resolveVideoUrl(data.id)
            : (data.url || `/api/videos/${data.id}`);
          return {
            kind: 'id',
            id: data.id,
            url: fullUrl,
            src: fullUrl,
            mime: data.mime || baseMime
          };
        }

        let isPublishingVideoProject = false;
        if (publishProjectBtn) {
          publishProjectBtn.addEventListener('click', async () => {
            if (isPublishingVideoProject) return;
            if (!currentGeneratedBlob) {
              setStatus('ولّد الفيديو أولاً ليتم نشره في قسم مشاركة مشاريع.');
              if (typeof window.showToast === 'function') window.showToast('ولّد الفيديو أولاً قبل النشر', true);
              return;
            }

            isPublishingVideoProject = true;
            const origBtnHtml = publishProjectBtn.innerHTML;
            const origBtnTitle = publishProjectBtn.getAttribute('title') || 'نشر في مشاركة المشاريع';
            publishProjectBtn.disabled = true;
            publishProjectBtn.setAttribute('aria-label', 'جاري رفع ونشر الفيديو');
            publishProjectBtn.setAttribute('title', 'جاري رفع ونشر الفيديو...');
            publishProjectBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-dasharray="28 18"/></svg>';
            setStatus('جاري رفع الفيديو وإعداده للنشر في مشاركة المشاريع...');

            try {
              const title = (captionInput && captionInput.value.trim()) || (introTitleInput && introTitleInput.value.trim()) || `فيديو مشروع (${slides.length} صور)`;
              const content = getVideoShareSummaryText();
              const durationSec = Number(getTotalDurationSec().toFixed(1));
              const baseMime = (currentGeneratedBlob.type || 'video/webm').toLowerCase().split(';')[0].trim();
              const images = [];
              let videoMeta = null;
              let videoUploadIssue = '';

              const staticBlocked = window.ImageServer
                ? window.ImageServer.isStaticHostWithoutBackend()
                : (window.VoiceComms && window.VoiceComms.isStaticHostWithoutBackend && window.VoiceComms.isStaticHostWithoutBackend());

              try {
                const cover = await uploadVideoCoverSlide(Array.isArray(slides) ? slides[0] : null, staticBlocked);
                if (cover) images.push(cover);
              } catch (_) {}

              if (!staticBlocked) {
                try {
                  videoMeta = await uploadGeneratedVideoToBackend(currentGeneratedBlob, false);
                } catch (err) {
                  videoUploadIssue = (err && err.message) ? err.message : 'تعذر رفع ملف الفيديو إلى الخادم';
                }
              } else {
                videoUploadIssue = 'الخادم غير متصل لحفظ ملفات الفيديو على الشبكة';
              }

              // Normalize to reject any invalid/blob URLs before publishing
              if (videoMeta && window.ShareProjectUtils && typeof window.ShareProjectUtils.normalizeShareVideoMeta === 'function') {
                videoMeta = window.ShareProjectUtils.normalizeShareVideoMeta(videoMeta, {
                  allowDataUrl: false,
                  resolveById: (id) => (window.ImageServer && typeof window.ImageServer.resolveVideoUrl === 'function')
                    ? window.ImageServer.resolveVideoUrl(id)
                    : `/api/videos/${id}`
                });
              }

              if (typeof window.publishProjectToCloudFeed === 'function') {
                try {
                  if (!videoMeta) {
                    const msg = videoUploadIssue || 'تعذر حفظ ملف الفيديو للمشاركة السحابية؛ يمكنك تنزيل الفيديو محلياً.';
                    setStatus(msg);
                    if (typeof window.showToast === 'function') window.showToast(msg, true);
                    // Only attempt local fallback if cloud video upload isn't available
                  } else {
                    await window.publishProjectToCloudFeed({
                      title,
                      domain: 'أخرى',
                      content,
                      tags: 'فيديو, مشروع بصري',
                      images,
                      mediaType: 'video',
                      video: videoMeta,
                      videoId: videoMeta.id || '',
                      videoUrl: videoMeta.url || videoMeta.src || '',
                      videoMime: videoMeta.mime || baseMime,
                      videoDurationSec: durationSec
                    });
                    if (typeof window.showToast === 'function') window.showToast('تم نشر مشروع الفيديو بنجاح في مشاركة المشاريع 🎬');
                    setStatus('تم نشر الفيديو بنجاح في قسم مشاركة مشاريع.');
                    return;
                  }
                } catch (cloudErr) {
                  if (!videoUploadIssue) {
                    videoUploadIssue = (cloudErr && cloudErr.message) ? cloudErr.message : 'تعذر المزامنة السحابية حالياً';
                  }
                }
              }

              let localOversizedWarning = '';
              if (!videoMeta) {
                const canStoreLocally = (window.ShareProjectUtils && typeof window.ShareProjectUtils.canPersistVideoDataUrlLocally === 'function')
                  ? window.ShareProjectUtils.canPersistVideoDataUrlLocally(currentGeneratedBlob.size)
                  : (currentGeneratedBlob.size > 0 && currentGeneratedBlob.size <= 2.2 * 1024 * 1024);
                if (canStoreLocally) {
                  try {
                    const dataUrl = await blobToDataUrl(currentGeneratedBlob);
                    if (/^data:video\/(webm|mp4|ogg)/i.test(dataUrl)) {
                      videoMeta = {
                        kind: 'data',
                        id: '',
                        url: dataUrl,
                        src: dataUrl,
                        mime: baseMime
                      };
                    }
                  } catch (_) {}
                } else {
                  const sizeMb = (currentGeneratedBlob.size / (1024 * 1024)).toFixed(1);
                  localOversizedWarning = `حجم الفيديو (${sizeMb} MB) يتجاوز حد التخزين المحلي في المتصفح؛ تم نشر الملخص وصورة الغلاف فقط ويمكنك تحميل الفيديو من المعمل.`;
                }
              }

              const authorName = (window.currentUser && window.currentUser.username) || 'طالب';
              const authorId = (window.currentUser && window.currentUser.id) || '#1001';
              const localPayload = {
                id: Date.now(),
                author: authorName,
                authorId: authorId,
                title: title,
                domain: 'أخرى',
                content: content,
                mediaType: videoMeta ? 'video' : (images.length ? 'image' : 'text'),
                video: videoMeta || null,
                videoId: (videoMeta && videoMeta.id) || '',
                videoUrl: (videoMeta && (videoMeta.url || videoMeta.src)) || '',
                videoMime: (videoMeta && videoMeta.mime) || '',
                videoDurationSec: durationSec,
                images: images,
                tags: ['فيديو', 'مشروع بصري'],
                status: 'ready',
                likes: 0,
                dislikes: 0,
                userReactions: {},
                comments: []
              };

              if (typeof window.addLocalSharedProject === 'function') {
                window.addLocalSharedProject(localPayload);
              } else if (Array.isArray(window.sharedProjects)) {
                window.sharedProjects.unshift(localPayload);
                if (typeof window.saveSharedProjects === 'function') window.saveSharedProjects(true);
                if (typeof window.renderSharedProjects === 'function') window.renderSharedProjects();
              } else {
                setStatus('تعذر الوصول إلى قائمة المشاريع المشتركة حالياً.');
                if (typeof window.showToast === 'function') window.showToast('تعذر الوصول إلى قائمة المشاريع المشتركة حالياً.', true);
                return;
              }
              if (typeof window.prependLocalFallbackProject === 'function') {
                window.prependLocalFallbackProject(localPayload);
              }

              if (localOversizedWarning || (!videoMeta && videoUploadIssue)) {
                const warnMsg = localOversizedWarning || videoUploadIssue;
                setStatus(warnMsg);
                if (typeof window.showToast === 'function') window.showToast(warnMsg, true);
              } else {
                if (typeof window.showToast === 'function') window.showToast('تم نشر مشروع الفيديو في مجتمع مشاركة المشاريع 🎬');
                setStatus('تم نشر الفيديو بنجاح في قسم مشاركة مشاريع.');
              }
            } finally {
              isPublishingVideoProject = false;
              publishProjectBtn.disabled = false;
              publishProjectBtn.innerHTML = origBtnHtml;
              publishProjectBtn.setAttribute('aria-label', origBtnTitle);
              publishProjectBtn.setAttribute('title', origBtnTitle);
            }
          });
        }

        if (dropzone && fileInput) {
          dropzone.addEventListener('click', () => fileInput.click());
          dropzone.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInput.click();
            }
          });
          ['dragenter', 'dragover'].forEach((evName) => {
            dropzone.addEventListener(evName, (e) => {
              e.preventDefault();
              dropzone.classList.add('dragover');
            });
          });
          ['dragleave', 'drop'].forEach((evName) => {
            dropzone.addEventListener(evName, (e) => {
              e.preventDefault();
              dropzone.classList.remove('dragover');
            });
          });
          dropzone.addEventListener('drop', (e) => {
            const dt = e.dataTransfer;
            if (dt && dt.files) handleFiles(Array.from(dt.files));
          });
          fileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files.length) {
              const picked = Array.from(e.target.files);
              e.target.value = '';
              handleFiles(picked);
            }
          });
        }

        if (clearBtn) {
          clearBtn.addEventListener('click', () => {
            if (isRunning) stopActiveProcess();
            slides.forEach((s) => { if (!s.isDuplicateRef) revokeSlideUrl(s); });
            slides = [];
            selectedPreviewIndex = 0;
            renderSlides();
            clearGeneratedVideoResult();
            setProgress(0);
            drawIdleCanvas();
            setStatus('تم مسح جميع الصور.');
          });
        }

        const playResultBtn = document.getElementById('i2vPlayResultBtn');
        const deleteResultInlineBtn = document.getElementById('i2vDeleteResultInlineBtn');

        function handleDeleteGeneratedVideo() {
          if (isRunning) stopActiveProcess();
          const hadVideo = !!(currentGeneratedBlob || currentGeneratedUrl || (resultBox && resultBox.classList.contains('active')));
          clearGeneratedVideoResult();
          setProgress(0);
          renderPreviewStill();
          const msg = hadVideo ? 'تم حذف الفيديو الناتج بنجاح 🗑️' : 'لا يوجد فيديو ناتج لحذفه حالياً.';
          setStatus(msg);
          if (typeof window.showToast === 'function') window.showToast(msg, !hadVideo);
        }

        if (clearVideoBtn) {
          clearVideoBtn.disabled = false;
          clearVideoBtn.addEventListener('click', (e) => {
            e.preventDefault();
            handleDeleteGeneratedVideo();
          });
        }

        if (deleteResultInlineBtn) {
          deleteResultInlineBtn.addEventListener('click', (e) => {
            e.preventDefault();
            handleDeleteGeneratedVideo();
          });
        }

        function setPlayResultButtonState(mode) {
          if (!playResultBtn) return;
          if (mode === 'pause') {
            playResultBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/></svg>';
            playResultBtn.setAttribute('aria-label', 'إيقاف مؤقت');
            playResultBtn.setAttribute('title', 'إيقاف مؤقت');
          } else if (mode === 'replay') {
            playResultBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>';
            playResultBtn.setAttribute('aria-label', 'إعادة التشغيل');
            playResultBtn.setAttribute('title', 'إعادة التشغيل');
          } else {
            playResultBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/></svg>';
            playResultBtn.setAttribute('aria-label', 'تشغيل الفيديو');
            playResultBtn.setAttribute('title', 'تشغيل الفيديو');
          }
        }

        if (playResultBtn && resultVideo) {
          playResultBtn.addEventListener('click', async () => {
            if (!currentGeneratedUrl && !resultVideo.src) {
              setStatus('لا يوجد فيديو مولّد لتشغيله بعد.');
              return;
            }
            try {
              if (resultVideo.paused) {
                resultVideo.muted = false;
                if (resultVideo.ended) resultVideo.currentTime = 0;
                await resultVideo.play();
                setPlayResultButtonState('pause');
              } else {
                resultVideo.pause();
                setPlayResultButtonState('play');
              }
            } catch (_) {
              try {
                resultVideo.muted = true;
                await resultVideo.play();
                setPlayResultButtonState('pause');
                setStatus('تم تشغيل الفيديو (صامت) — يمكنك رفع الصوت من شريط المشغل.');
              } catch (_2) {
                setStatus('تعذر تشغيل الفيديو داخل المتصفح؛ يمكنك تحميله مباشرة من زر التحميل.');
              }
            }
          });
          resultVideo.addEventListener('play', () => setPlayResultButtonState('pause'));
          resultVideo.addEventListener('pause', () => setPlayResultButtonState('play'));
          resultVideo.addEventListener('ended', () => setPlayResultButtonState('replay'));
        }

        // Reactive live controls
        if (ratioSelect) ratioSelect.addEventListener('change', updateCanvasDimensions);
        if (qualitySelect) qualitySelect.addEventListener('change', updateCanvasDimensions);
        if (durationInput) {
          durationInput.addEventListener('input', () => { updateSummaryBadges(); renderSlides(); });
          durationInput.addEventListener('change', () => { updateSummaryBadges(); renderSlides(); });
          durationInput.addEventListener('blur', () => {
            const parsed = getGlobalSlideDurationSec();
            durationInput.value = String(parsed);
            updateSummaryBadges();
            renderSlides();
          });
        }
        if (transitionDurInput) {
          transitionDurInput.addEventListener('blur', () => {
            const parsed = parseLocaleDecimal(transitionDurInput.value, 0.5);
            const clamped = Math.max(0.15, Math.min(1.5, Number.isFinite(parsed) ? parsed : 0.5));
            transitionDurInput.value = String(Number(clamped.toFixed(2)));
          });
        }
        [introTitleInput, introSecSelect].forEach((el) => {
          if (el) {
            el.addEventListener('input', updateSummaryBadges);
            el.addEventListener('change', updateSummaryBadges);
          }
        });
        [motionSelect, filterSelect, captionPosSelect, captionSizeSelect, captionColorInput, watermarkChk, captionInput].forEach((el) => {
          if (el) {
            el.addEventListener('input', renderPreviewStill);
            el.addEventListener('change', renderPreviewStill);
          }
        });
        if (brightnessInput) {
          brightnessInput.addEventListener('input', () => {
            const lbl = document.getElementById('i2vBrightVal');
            if (lbl) lbl.textContent = brightnessInput.value + '%';
            renderPreviewStill();
          });
        }
        if (contrastInput) {
          contrastInput.addEventListener('input', () => {
            const lbl = document.getElementById('i2vContrastVal');
            if (lbl) lbl.textContent = contrastInput.value + '%';
            renderPreviewStill();
          });
        }
        if (captionBgInput) {
          captionBgInput.addEventListener('input', () => {
            const lbl = document.getElementById('i2vCapBgVal');
            if (lbl) lbl.textContent = captionBgInput.value + '%';
            renderPreviewStill();
          });
        }
        if (audioVolumeInput) {
          audioVolumeInput.addEventListener('input', () => {
            const lbl = document.getElementById('i2vVolVal');
            if (lbl) lbl.textContent = audioVolumeInput.value + '%';
          });
        }

        const audioFileNameEl = document.getElementById('i2vAudioFileName');
        const audioClearBtn = document.getElementById('i2vAudioClearBtn');

        function syncAudioFileUi() {
          const file = audioInput && audioInput.files && audioInput.files[0];
          const label = (window.Img2VidUtils && typeof window.Img2VidUtils.formatAudioSelectionLabel === 'function')
            ? window.Img2VidUtils.formatAudioSelectionLabel(file ? file.name : '')
            : (file ? file.name : 'لم يتم اختيار ملف صوتي');
          if (audioFileNameEl) {
            audioFileNameEl.textContent = label;
            audioFileNameEl.classList.toggle('has-file', Boolean(file));
          }
          if (audioClearBtn) {
            audioClearBtn.classList.toggle('hidden', !file);
          }
        }

        if (audioInput && !audioInput.__i2vAudioUiBound) {
          audioInput.__i2vAudioUiBound = true;
          audioInput.addEventListener('change', syncAudioFileUi);
        }
        if (audioClearBtn && !audioClearBtn.__i2vAudioClearBound) {
          audioClearBtn.__i2vAudioClearBound = true;
          audioClearBtn.addEventListener('click', () => {
            if (audioInput) audioInput.value = '';
            syncAudioFileUi();
          });
        }
        syncAudioFileUi();

        const reverseOrderBtn = document.getElementById('i2vReverseOrderBtn');
        function reverseSlidesOrder() {
          if (isRunning) stopActiveProcess();
          if (slides.length < 2) {
            const msg = 'أضف صورتين على الأقل لتتمكن من عكس الترتيب.';
            setStatus(msg);
            if (typeof window.showToast === 'function') window.showToast(msg, true);
            return;
          }
          slides.reverse();
          selectedPreviewIndex = 0;
          renderSlides();
          renderPreviewStill();
          const msg = 'تم عكس ترتيب الشرائح بنجاح 🔄';
          setStatus(msg);
          if (typeof window.showToast === 'function') window.showToast(msg);
        }
        if (reverseOrderBtn) {
          reverseOrderBtn.addEventListener('click', reverseSlidesOrder);
        }

        function applyPresetDuration(sec) {
          const targetSec = Math.max(1, Math.min(20, parseFloat(sec) || 2.5));
          if (durationInput) durationInput.value = targetSec;
          slides.forEach((s) => {
            s.duration = targetSec;
          });
          document.querySelectorAll('.i2v-dur-preset-chip').forEach((btn) => {
            const btnSec = parseFloat(btn.dataset.sec);
            btn.classList.toggle('active', Math.abs(btnSec - targetSec) < 0.1);
          });
          renderSlides();
          renderPreviewStill();
          updateSummaryBadges();
          const msg = `تم تطبيق مدة ${targetSec} ثانية على جميع الشرائح ⏱️`;
          setStatus(msg);
          if (typeof window.showToast === 'function') window.showToast(msg);
        }

        document.querySelectorAll('.i2v-dur-preset-chip').forEach((btn) => {
          btn.addEventListener('click', () => {
            applyPresetDuration(btn.dataset.sec);
          });
        });

        // NVIDIA NIM / AI Video Assistant
        const nvidiaAiBtn = document.getElementById('i2vNvidiaAiBtn');
        const aiBanner = document.getElementById('i2vAiBanner');
        const aiBannerClose = document.getElementById('i2vAiBannerClose');
        const aiBannerSummary = document.getElementById('i2vAiBannerSummary');
        const aiBannerHeading = document.getElementById('i2vAiBannerHeading');
        const aiProgressBox = document.getElementById('i2vAiProgressBox');
        const aiProgressLabel = document.getElementById('i2vAiProgressLabel');
        const aiProgressPct = document.getElementById('i2vAiProgressPct');
        const aiProgressBar = document.getElementById('i2vAiProgressBar');

        function setAiAssistProgress(pct, label, show) {
          const clamped = Math.max(0, Math.min(100, Math.round(pct)));
          if (aiProgressBox) aiProgressBox.classList.toggle('hidden', show === false);
          if (aiProgressBar) aiProgressBar.style.width = `${clamped}%`;
          if (aiProgressPct) aiProgressPct.textContent = `${clamped}%`;
          if (aiProgressLabel && label) aiProgressLabel.textContent = label;
          if (show !== false) {
            setProgress(clamped, label || 'جاري التحسين بالذكاء الاصطناعي...', clamped < 100);
          }
        }

        async function triggerNvidiaAiAssist() {
          if (isRunning) return;
          if (!slides.length) {
            const msg = 'يرجى إضافة صور أولاً ليتمكن الذكاء الاصطناعي من تحليلها وتنسيق المشروع.';
            setStatus(msg);
            if (typeof window.showToast === 'function') window.showToast(msg, true);
            return;
          }

          const origBtnHtml = nvidiaAiBtn ? nvidiaAiBtn.innerHTML : '';
          if (nvidiaAiBtn) {
            nvidiaAiBtn.disabled = true;
            nvidiaAiBtn.innerHTML = '<span class="i2v-ai-icon" aria-hidden="true">⏳</span><span>جاري التحسين...</span>';
          }
          let aiStagePct = 20;
          setAiAssistProgress(20, 'جاري تحليل الشرائح وإعداد الطلب...', true);
          setStatus('جاري استشارة NVIDIA AI لتحسين العناوين والحركات (20%)...');

          const aiTicker = setInterval(() => {
            if (aiStagePct < 82) {
              aiStagePct = Math.min(82, aiStagePct + 12);
              const msgStage = aiStagePct < 55
                ? 'جاري استشارة NVIDIA AI لبناء السيناريو...'
                : 'جاري اختيار الحركات والعناوين المناسبة للشرائح...';
              setAiAssistProgress(aiStagePct, msgStage, true);
              setStatus(`${msgStage} (${aiStagePct}%)`);
            }
          }, 450);

          try {
            const payload = {
              title: (introTitleInput && introTitleInput.value.trim()) || (captionInput && captionInput.value.trim()) || '',
              slides: slides.map((s) => ({ name: s.name, caption: s.caption || '' })),
              currentMotion: motionSelect ? motionSelect.value : 'zoomIn',
              currentTransition: transitionSelect ? transitionSelect.value : 'crossfade',
              currentRatio: ratioSelect ? ratioSelect.value : '16:9',
              currentDuration: getGlobalSlideDurationSec()
            };

            const assistUrl = (window.ImageServer && typeof window.ImageServer.apiUrl === 'function')
              ? window.ImageServer.apiUrl('/api/ai-video-assist')
              : '/api/ai-video-assist';
            const headers = (typeof window.getAuthHeaders === 'function')
              ? await window.getAuthHeaders({ 'Content-Type': 'application/json' })
              : { 'Content-Type': 'application/json' };
            const res = await fetch(assistUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload)
            });

            clearInterval(aiTicker);
            setAiAssistProgress(90, 'جاري تطبيق الاقتراحات على الشرائح...', true);

            const data = await res.json().catch(() => null);
            if (!data || !data.ok) {
              throw new Error((data && data.error) || 'تعذر استلام نتيجة التحسين');
            }

            // 1. Apply title & intro
            if (data.title) {
              if (captionInput) captionInput.value = data.title;
              if (introTitleInput) introTitleInput.value = data.introTitle || data.title;
              if (introSecSelect && (!introSecSelect.value || introSecSelect.value === '0')) {
                introSecSelect.value = '2';
              }
            }

            // 2. Apply motion & transition
            if (data.recommendedMotion && motionSelect) {
              motionSelect.value = data.recommendedMotion;
            }
            if (data.recommendedTransition && transitionSelect) {
              transitionSelect.value = data.recommendedTransition;
            }

            // 3. Apply recommended duration
            if (data.recommendedDuration) {
              if (durationInput) durationInput.value = data.recommendedDuration;
              document.querySelectorAll('.i2v-dur-preset-chip').forEach((btn) => {
                btn.classList.toggle('active', Math.abs(parseLocaleDecimal(btn.dataset.sec, 0) - data.recommendedDuration) < 0.2);
              });
            }

            // 4. Apply slide captions
            if (Array.isArray(data.slideCaptions)) {
              slides.forEach((slide, idx) => {
                if (data.slideCaptions[idx]) {
                  slide.caption = data.slideCaptions[idx];
                }
              });
            }

            renderSlides();
            renderPreviewStill();
            updateSummaryBadges();

            // 5. Show clean AI banner
            if (aiBanner && aiBannerSummary) {
              const providerLabel = data.provider === 'nvidia-nemotron'
                ? '⚡ اقتراحات محرك NVIDIA NIM (Nemotron)'
                : (data.provider === 'gemini-fallback' ? '✨ اقتراحات المساعد الذكي' : '💡 التنسيق الذكي للمشروع');
              if (aiBannerHeading) aiBannerHeading.textContent = providerLabel;
              aiBannerSummary.textContent = data.summary || 'تم تنسيق عناوين الشرائح واختيار أنسب حركات سينمائية للمشروع.';
              aiBanner.classList.remove('hidden');
            }

            setAiAssistProgress(100, 'اكتمل التحسين بالذكاء الاصطناعي ✅', true);
            setTimeout(() => { if (!isRunning) setAiAssistProgress(100, '', false); }, 1800);

            const successMsg = data.provider === 'nvidia-nemotron'
              ? 'تم تحسين المشروع بنجاح بواسطة NVIDIA AI (100%) 🚀'
              : 'تم تحسين المشروع وإعداد النصوص والحركات بنجاح (100%) ✨';
            setStatus(successMsg);
            if (typeof window.showToast === 'function') window.showToast(successMsg);
          } catch (err) {
            clearInterval(aiTicker);
            console.warn('[nvidia-ai-assist]', err);
            // Local heuristic fallback
            if (window.Img2VidUtils && typeof window.Img2VidUtils.generateHeuristicVideoAssistance === 'function') {
              setAiAssistProgress(90, 'جاري تطبيق التنسيق الذكي السريع...', true);
              const local = window.Img2VidUtils.generateHeuristicVideoAssistance({
                title: (introTitleInput && introTitleInput.value.trim()) || (captionInput && captionInput.value.trim()) || '',
                slides: slides.map((s) => ({ name: s.name, caption: s.caption || '' })),
                currentDuration: getGlobalSlideDurationSec()
              });
              if (captionInput && local.title) captionInput.value = local.title;
              if (introTitleInput && local.introTitle) introTitleInput.value = local.introTitle;
              if (motionSelect && local.recommendedMotion) motionSelect.value = local.recommendedMotion;
              if (Array.isArray(local.slideCaptions)) {
                slides.forEach((s, idx) => { if (local.slideCaptions[idx]) s.caption = local.slideCaptions[idx]; });
              }
              renderSlides();
              renderPreviewStill();
              updateSummaryBadges();
              setAiAssistProgress(100, 'اكتمل التنسيق السريع ✅', true);
              setTimeout(() => { if (!isRunning) setAiAssistProgress(100, '', false); }, 1800);
              const localMsg = 'تم تطبيق التنسيق الذكي السريع للشرائح والعناوين ✨';
              setStatus(localMsg);
              if (typeof window.showToast === 'function') window.showToast(localMsg);
            } else {
              setAiAssistProgress(0, '', false);
              const errMsg = 'تعذر الاتصال بخدمة الذكاء الاصطناعي حالياً؛ تحقق من الاتصال بالخادم.';
              setStatus(errMsg);
              if (typeof window.showToast === 'function') window.showToast(errMsg, true);
            }
          } finally {
            clearInterval(aiTicker);
            if (nvidiaAiBtn) {
              nvidiaAiBtn.disabled = false;
              nvidiaAiBtn.innerHTML = origBtnHtml || '✨ تحسين ذكي';
            }
          }
        }

        if (nvidiaAiBtn) {
          nvidiaAiBtn.addEventListener('click', triggerNvidiaAiAssist);
        }
        if (aiBannerClose && aiBanner) {
          aiBannerClose.addEventListener('click', () => {
            aiBanner.classList.add('hidden');
          });
        }

        if (previewBtn) previewBtn.addEventListener('click', startPreview);
        if (generateBtn) generateBtn.addEventListener('click', startGenerateVideo);
        if (stopBtn) stopBtn.addEventListener('click', stopActiveProcess);

        document.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          if (isRunning) stopActiveProcess();
          else if (activeDrawerKey) closeI2vDrawer();
        });

        window.getSlides = function () { return slides.slice(); };
        window.generateVideoFromUserImages = function () { return startGenerateVideo(); };
        window.previewUserImagesSlideshow = function () { return startPreview(); };
        window.i2vReverseSlides = reverseSlidesOrder;
        window.i2vApplyPresetDuration = applyPresetDuration;
        window.i2vTriggerNvidiaAiAssist = triggerNvidiaAiAssist;
        window.i2vOpenDrawer = openI2vDrawer;
        window.i2vCloseDrawer = closeI2vDrawer;

        updateCanvasDimensions();
        updateSummaryBadges();
        syncEmptyOverlay();
      })();
