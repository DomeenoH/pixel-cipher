import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    Upload, RefreshCcw, Lock, Unlock, Zap, CheckCircle2,
    Terminal, ChevronUp, ChevronDown, Cpu, Download, Eye,
    Image as ImageIcon, FileCode2, Layers, Timer, Activity,
    AlertTriangle, RotateCcw, ArrowRight, Github
} from 'lucide-react';

// -----------------------------------------------------------------------------
// 配置 & 文案
// -----------------------------------------------------------------------------

const TEXTS = {
    appTitle: "像素加密工坊",
    appBadge: "STUDIO",
    dragDrop: "点击或拖拽图片至此",
    dragSub: "支持 GIF / PNG / JPG (支持 Ctrl+V 粘贴)",
    dragOverlay: "释放以替换当前图片",
    init: "引擎初始化...",
    processing: "处理中...",
    ready: "就绪",
    btnEncrypt: "混淆 (Encrypt)",
    btnDecrypt: "还原 (Decrypt)",
    btnSave: "导出",
    levelLabel: "混淆层级",
    levelZero: "原始状态",
    consoleTitle: "系统日志",
    compareTip: "按住对比上一轮结果",
    repoUrl: "https://github.com/domeenoh/pixel-cipher" // 你的仓库地址
};

// 外部库 CDN
const OMGGIF_SCRIPT = "https://unpkg.com/omggif@1.0.10/omggif.js";
const GIFJS_SCRIPT = "https://unpkg.com/gif.js@0.2.0/dist/gif.js";
const GIF_WORKER_URL = "https://unpkg.com/gif.js@0.2.0/dist/gif.worker.js";

// -----------------------------------------------------------------------------
// 核心算法 Worker
// -----------------------------------------------------------------------------

const IMAGE_WORKER_CODE = `
  function gilbert2d(width, height) {
      const totalPoints = width * height;
      const coordinates = new Int32Array(totalPoints * 2); 
      let cursor = 0;
      const stack = [];
      if (width >= height) stack.push({x:0, y:0, ax:width, ay:0, bx:0, by:height});
      else stack.push({x:0, y:0, ax:0, ay:height, bx:width, by:0});

      while (stack.length > 0) {
          const {x, y, ax, ay, bx, by} = stack.pop();
          const w = Math.abs(ax + ay), h = Math.abs(bx + by);
          const dax = Math.sign(ax), day = Math.sign(ay);
          const dbx = Math.sign(bx), dby = Math.sign(by);

          if (h === 1) {
              for (let i = 0; i < w; i++) { coordinates[cursor++] = x + i * dax; coordinates[cursor++] = y + i * day; }
              continue;
          }
          if (w === 1) {
              for (let i = 0; i < h; i++) { coordinates[cursor++] = x + i * dbx; coordinates[cursor++] = y + i * dby; }
              continue;
          }

          let ax2 = Math.floor(ax / 2), ay2 = Math.floor(ay / 2);
          let bx2 = Math.floor(bx / 2), by2 = Math.floor(by / 2);
          const w2 = Math.abs(ax2 + ay2), h2 = Math.abs(bx2 + by2);

          if (2 * w > 3 * h) {
              if ((w2 % 2) && (w > 2)) { ax2 += dax; ay2 += day; }
              stack.push({ x: x + ax2, y: y + ay2, ax: ax - ax2, ay: ay - ay2, bx: bx, by: by });
              stack.push({ x: x, y: y, ax: ax2, ay: ay2, bx: bx, by: by });
          } else {
              if ((h2 % 2) && (h > 2)) { bx2 += dbx; by2 += dby; }
              stack.push({ x: x + (ax - dax) + (bx2 - dbx), y: y + (ay - day) + (by2 - dby), ax: -bx2, ay: -by2, bx: -(ax - ax2), by: -(ay - ay2) });
              stack.push({ x: x + bx2, y: y + by2, ax: ax, ay: ay, bx: bx - bx2, by: by - by2 });
              stack.push({ x: x, y: y, ax: bx2, ay: by2, bx: ax2, by: ay2 });
          }
      }
      return coordinates;
  }

  function processBuffer(buffer, width, height, mode, curve) {
      const pixelCount = width * height;
      const newBuffer = new Uint8ClampedArray(buffer.length);
      const offset = Math.round((Math.sqrt(5)-1)/2 * pixelCount); 
      
      for(let i=0; i<pixelCount; i++){
          const oldX = curve[i*2], oldY = curve[i*2+1];
          const newIdx = (i + offset) % pixelCount;
          const newX = curve[newIdx*2], newY = curve[newIdx*2+1];
          
          let srcIdx, dstIdx;
          if (mode === 'encrypt') {
             srcIdx = 4 * (oldX + oldY * width);
             dstIdx = 4 * (newX + newY * width);
          } else {
             dstIdx = 4 * (oldX + oldY * width);
             srcIdx = 4 * (newX + newY * width);
          }
          
          newBuffer[dstIdx] = buffer[srcIdx];
          newBuffer[dstIdx+1] = buffer[srcIdx+1];
          newBuffer[dstIdx+2] = buffer[srcIdx+2];
          newBuffer[dstIdx+3] = buffer[srcIdx+3];
      }
      return newBuffer;
  }

  self.onmessage = function(e) {
      const { id, type, width, height, imageData, mode } = e.data;
      const start = performance.now();
      try {
          if (type === 'single') {
              const curve = gilbert2d(width, height);
              const resultBuffer = processBuffer(imageData, width, height, mode, curve);
              const end = performance.now();
              self.postMessage({ id, success: true, resultBuffer, time: end - start }, [resultBuffer.buffer]);
          }
      } catch (err) {
          self.postMessage({ id, success: false, error: err.message });
      }
  };
`;

const loadScript = (src) => {
    return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
        const script = document.createElement('script');
        script.src = src;
        script.crossOrigin = "anonymous";
        script.onload = () => {
            if (src.includes('omggif') && !window.Omggif && window.GifReader) window.Omggif = { GifReader: window.GifReader };
            resolve();
        };
        script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
        document.head.appendChild(script);
    });
};

// -----------------------------------------------------------------------------
// UI 组件
// -----------------------------------------------------------------------------

const GlassButton = ({ children, onClick, disabled, active, variant = 'normal', className = '', icon: Icon, title }) => {
    const base = "h-11 px-3 sm:px-5 rounded-xl font-medium text-sm transition-all duration-300 flex items-center justify-center gap-2 select-none backdrop-blur-md border outline-none focus:ring-0 whitespace-nowrap";
    const variants = {
        normal: "bg-zinc-800/60 border-zinc-700/50 text-zinc-300 hover:bg-zinc-700/80 hover:text-white hover:border-zinc-500 hover:shadow-lg",
        primary: "bg-yellow-500/10 border-yellow-500/30 text-yellow-400 hover:bg-yellow-500/20 hover:border-yellow-500 shadow-[0_0_15px_-3px_rgba(234,179,8,0.2)]",
        success: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-500 shadow-[0_0_15px_-3px_rgba(16,185,129,0.2)]",
        active: "bg-zinc-100 border-white text-black shadow-[0_0_20px_rgba(255,255,255,0.2)] scale-105",
        ghost: "border-transparent bg-transparent text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/30"
    };
    return (
        <button onClick={onClick} disabled={disabled} className={`${base} ${active ? variants.active : variants[variant]} ${disabled ? "opacity-40 cursor-not-allowed" : "active:scale-95"} ${className}`} title={title}>
            {Icon && <Icon size={16} strokeWidth={2.5} />}
            {children}
        </button>
    );
};

const StatsItem = ({ icon: Icon, label, value, loading }) => (
    <div className="flex flex-col items-center justify-center p-2.5 bg-zinc-900/40 rounded-lg border border-zinc-800/50 min-w-[70px]">
        <div className="text-zinc-500 mb-1 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider">
            <Icon size={10} /> {label}
        </div>
        <div className={`text-xs font-semibold text-zinc-300 ${loading ? 'animate-pulse bg-zinc-800 rounded h-4 w-12 text-transparent' : ''}`}>
            {value || '-'}
        </div>
    </div>
);

const LogDrawer = ({ logs, visible, setVisible, fileMeta, progress, status }) => {
    const endRef = useRef(null);
    useEffect(() => { if (visible) endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [logs, visible]);

    return (
        <div className={`absolute bottom-0 left-0 right-0 bg-zinc-950/95 backdrop-blur-2xl border-t border-zinc-800 transition-all duration-300 z-30 flex flex-col ${visible ? 'h-72' : 'h-9'}`}>
            <div onClick={() => setVisible(!visible)} className="h-9 shrink-0 flex items-center justify-between px-4 cursor-pointer hover:bg-zinc-900/50 transition-colors border-b border-zinc-800/50 group">
                <div className="flex items-center gap-3">
                    <div className={`w-2 h-2 rounded-full ${progress > 0 && progress < 100 ? 'bg-yellow-500 animate-pulse' : 'bg-zinc-700'}`} />
                    <span className="text-xs font-mono text-zinc-400 group-hover:text-zinc-200 transition-colors">
                        {status || "Ready"}
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    {visible ? <ChevronDown size={14} className="text-zinc-500" /> : <ChevronUp size={14} className="text-zinc-500" />}
                </div>
            </div>

            <div className="flex-1 overflow-hidden flex flex-col sm:flex-row">
                <div className="p-4 border-b sm:border-b-0 sm:border-r border-zinc-800 bg-black/20 w-full sm:w-64 shrink-0 space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                        <StatsItem icon={FileCode2} label={TEXTS.stats?.format || "格式"} value={fileMeta?.realType} />
                        <StatsItem icon={ImageIcon} label={TEXTS.stats?.dim || "尺寸"} value={fileMeta?.dimensions} />
                        <StatsItem icon={Layers} label={TEXTS.stats?.frames || "帧数"} value={fileMeta?.frames} />
                        <StatsItem icon={Timer} label={TEXTS.stats?.time || "耗时"} value={fileMeta?.duration} loading={progress > 0 && progress < 100} />
                    </div>
                    {progress > 0 && (
                        <div className="h-1 w-full bg-zinc-800 rounded-full overflow-hidden mt-2">
                            <div className="h-full bg-yellow-600/80 transition-all duration-300" style={{ width: `${progress}%` }} />
                        </div>
                    )}
                </div>
                <div className="flex-1 overflow-y-auto p-4 font-mono text-[11px] space-y-1.5 bg-black/40">
                    {logs.map((log, i) => (
                        <div key={i} className="flex gap-2 text-zinc-400 border-b border-zinc-800/30 pb-1 last:border-0">
                            <span className="opacity-30 select-none shrink-0">[{log.time}]</span>
                            <span className={`break-all ${log.type === 'error' ? 'text-red-400' : log.type === 'success' ? 'text-emerald-400' : 'text-zinc-300'}`}>{log.msg}</span>
                        </div>
                    ))}
                    <div ref={endRef} />
                </div>
            </div>
        </div>
    );
};

// -----------------------------------------------------------------------------
// 主应用逻辑
// -----------------------------------------------------------------------------

export default function App() {
    // --- 核心状态 ---
    const [urls, setUrls] = useState({ current: null, prev: null, original: null });
    const [level, setLevel] = useState(0);

    // --- 辅助状态 ---
    const [file, setFile] = useState(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [status, setStatus] = useState(TEXTS.ready);
    const [logs, setLogs] = useState([]);
    const [consoleOpen, setConsoleOpen] = useState(false);
    const [isHovering, setIsHovering] = useState(false); // 拖拽悬浮
    const [isHolding, setIsHolding] = useState(false); // 对比按住

    const [meta, setMeta] = useState(null);
    const workerRef = useRef(null);
    const fileInputRef = useRef(null);
    const startTimeRef = useRef(0);
    const [libsReady, setLibsReady] = useState(false);
    const [gifWorkerUrl, setGifWorkerUrl] = useState(null);

    const log = useCallback((msg, type = 'info') => {
        setLogs(p => [...p, { time: new Date().toLocaleTimeString('en-US', { hour12: false, fractionalSecondDigits: 2 }), msg, type }]);
    }, []);

    // --- 初始化 Worker ---
    useEffect(() => {
        const blob = new Blob([IMAGE_WORKER_CODE], { type: "text/javascript" });
        workerRef.current = new Worker(URL.createObjectURL(blob));

        (async () => {
            try {
                await Promise.all([loadScript(OMGGIF_SCRIPT), loadScript(GIFJS_SCRIPT)]);
                const res = await fetch(GIF_WORKER_URL);
                const txt = await res.text();
                setGifWorkerUrl(URL.createObjectURL(new Blob([txt], { type: 'application/javascript' })));
                setLibsReady(true);
                log("引擎初始化完成", 'success');
            } catch (e) { log(e.message, 'error'); }
        })();

        return () => {
            workerRef.current?.terminate();
            if (gifWorkerUrl) URL.revokeObjectURL(gifWorkerUrl);
        };
    }, [log]);

    // --- 全局粘贴监听 ---
    useEffect(() => {
        const handlePaste = (e) => {
            if (e.clipboardData && e.clipboardData.items) {
                for (let i = 0; i < e.clipboardData.items.length; i++) {
                    const item = e.clipboardData.items[i];
                    if (item.type.indexOf("image") !== -1) {
                        const blob = item.getAsFile();
                        log("检测到粘贴操作，正在加载图片...", 'success');
                        handleFile(blob);
                        break;
                    }
                }
            }
        };
        document.addEventListener('paste', handlePaste);
        return () => document.removeEventListener('paste', handlePaste);
    }, []);

    // --- 文件处理核心逻辑 ---
    const handleFile = (f) => {
        // 1. 清理旧资源
        if (urls.current) URL.revokeObjectURL(urls.current);
        if (urls.prev) URL.revokeObjectURL(urls.prev);
        if (urls.original) URL.revokeObjectURL(urls.original);

        // 2. 重置状态
        if (!f) {
            setUrls({ current: null, prev: null, original: null });
            setFile(null);
            setLevel(0);
            setMeta(null);
            setLogs([]);
            return;
        }

        // 3. 加载新文件
        const url = URL.createObjectURL(f);
        setUrls({ current: url, prev: null, original: url });
        setFile(f);
        setLevel(0); // 新图片归零

        // 分析元数据
        const img = new Image();
        img.src = url;
        img.onload = () => {
            setMeta({
                realType: f.type.split('/')[1]?.toUpperCase() || 'UNK',
                dimensions: `${img.naturalWidth}x${img.naturalHeight}`,
                frames: f.type === 'image/gif' ? '检测中...' : '1'
            });
        };
        log(`载入文件: ${f.name}`);
    };

    const detectRealFileType = async (inputFile) => {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = function (e) {
                if (e.target.readyState === FileReader.DONE) {
                    const arr = (new Uint8Array(e.target.result)).subarray(0, 4);
                    let header = "";
                    for (let i = 0; i < arr.length; i++) header += arr[i].toString(16).toUpperCase();
                    if (header.startsWith("47494638")) resolve('GIF');
                    else if (header.startsWith("89504E47")) resolve('PNG');
                    else if (header.startsWith("FFD8FF")) resolve('JPG');
                    else resolve('UNKNOWN');
                } else { resolve('UNKNOWN'); }
            };
            reader.readAsArrayBuffer(inputFile.slice(0, 4));
        });
    };

    // --- 执行处理 (线性逻辑) ---
    const runProcess = async (targetMode) => {
        if (!libsReady) return alert("引擎加载中...");

        setIsProcessing(true);
        setProgress(0);
        setStatus(TEXTS.processing);
        startTimeRef.current = Date.now();

        const src = urls.current;

        log(`>>> 启动任务: ${targetMode === 'encrypt' ? '混淆' : '还原'} (当前层级: ${level})`);

        try {
            if (!src) throw new Error("输入源丢失");

            const blob = await fetch(src).then(r => r.blob());
            const realType = await detectRealFileType(blob);
            setMeta(p => ({ ...p, realType }));

            const isGif = realType && realType.startsWith('GIF');
            await new Promise(r => setTimeout(r, 50));

            const resultUrl = isGif
                ? await processGif(targetMode, src)
                : await processStatic(targetMode, src);

            if (urls.prev && urls.prev !== urls.original) URL.revokeObjectURL(urls.prev);

            setUrls(prevUrls => ({
                original: prevUrls.original,
                prev: prevUrls.current,
                current: resultUrl
            }));

            if (targetMode === 'encrypt') setLevel(l => l + 1);
            else setLevel(l => l - 1);

            log("处理完成", 'success');

            const duration = ((Date.now() - startTimeRef.current) / 1000).toFixed(1) + 's';
            setMeta(p => ({ ...p, duration }));

        } catch (e) {
            log(e.message, 'error');
            alert("错误: " + e.message);
        } finally {
            setIsProcessing(false);
            setStatus(TEXTS.ready);
            setProgress(100);
        }
    };

    const invokeWorker = (data, w, h, m) => new Promise((resolve, reject) => {
        const id = Math.random();
        const handler = (e) => {
            if (e.data.id === id) {
                workerRef.current.removeEventListener('message', handler);
                e.data.success ? resolve(e.data.resultBuffer) : reject(e.data.error);
            }
        };
        workerRef.current.addEventListener('message', handler);
        workerRef.current.postMessage({ id, type: 'single', width: w, height: h, imageData: data, mode: m }, [data.buffer]);
    });

    const processStatic = (m, src) => new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = src;
        img.onload = async () => {
            const cvs = document.createElement('canvas');
            cvs.width = img.naturalWidth; cvs.height = img.naturalHeight;
            const ctx = cvs.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, cvs.width, cvs.height);
            const res = await invokeWorker(data.data, cvs.width, cvs.height, m);
            ctx.putImageData(new ImageData(new Uint8ClampedArray(res), cvs.width, cvs.height), 0, 0);
            cvs.toBlob(b => resolve(URL.createObjectURL(b)), 'image/png');
        };
        img.onerror = reject;
    });

    const processGif = async (m, src) => {
        const resp = await fetch(src);
        const buf = await resp.arrayBuffer();
        const gr = new window.Omggif.GifReader(new Uint8Array(buf));
        const w = gr.width, h = gr.height, frames = gr.numFrames();
        setMeta(p => ({ ...p, frames }));

        const gif = new window.GIF({ workers: 1, quality: 1, width: w, height: h, workerScript: gifWorkerUrl, repeat: 0, dither: false });
        gif.on('progress', p => setProgress(80 + p * 20));

        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        ctx.canvas.width = w; ctx.canvas.height = h;
        const tmp = document.createElement('canvas').getContext('2d');
        tmp.canvas.width = w; tmp.canvas.height = h;
        const frameData = new Uint8Array(w * h * 4);
        let prev = null;

        for (let i = 0; i < frames; i++) {
            setProgress((i / frames) * 80);
            if (i % 5 === 0) setStatus(`帧处理 ${i + 1}/${frames}`);

            const info = gr.frameInfo(i);
            if (i > 0) {
                const pi = gr.frameInfo(i - 1);
                if (pi.disposal === 2) ctx.clearRect(pi.x, pi.y, pi.width, pi.height);
                else if (pi.disposal === 3 && prev) ctx.putImageData(prev, 0, 0);
            }
            if (info.disposal === 3) prev = ctx.getImageData(0, 0, w, h);

            frameData.fill(0);
            gr.decodeAndBlitFrameRGBA(i, frameData);
            tmp.clearRect(0, 0, w, h);
            tmp.putImageData(new ImageData(new Uint8ClampedArray(frameData), w, h), 0, 0);
            ctx.drawImage(tmp.canvas, 0, 0);

            const full = ctx.getImageData(0, 0, w, h);
            const res = await invokeWorker(full.data, w, h, m);
            const delay = Math.max(info.delay * 10, 40);
            gif.addFrame(new ImageData(new Uint8ClampedArray(res), w, h), { delay, copy: true });
        }

        setStatus("封装 GIF...");
        return new Promise(resolve => {
            gif.on('finished', b => resolve(URL.createObjectURL(b)));
            gif.render();
        });
    };

    const onDragOver = (e) => { e.preventDefault(); setIsHovering(true); };
    const onDragLeave = () => setIsHovering(false);
    const onDrop = (e) => {
        e.preventDefault();
        setIsHovering(false);
        if (e.dataTransfer.files?.[0]) handleFile(e.dataTransfer.files[0]);
    };

    return (
        <div
            className="h-screen w-screen bg-zinc-950 text-zinc-200 overflow-hidden flex flex-col font-sans selection:bg-yellow-500/30"
            onPaste={() => { }}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
        >

            {isHovering && (
                <div className="absolute inset-0 z-50 bg-yellow-500/20 backdrop-blur-sm border-4 border-yellow-500 border-dashed m-4 rounded-3xl flex items-center justify-center pointer-events-none">
                    <div className="text-3xl font-bold text-yellow-400 flex items-center gap-4 bg-black/50 px-8 py-4 rounded-xl">
                        <Upload size={48} />
                        {TEXTS.dragOverlay}
                    </div>
                </div>
            )}

            {/* Header */}
            <header className="h-16 border-b border-zinc-800/50 bg-zinc-900/30 flex items-center justify-between px-4 sm:px-6 shrink-0 z-20 backdrop-blur-md">
                <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-yellow-500 to-amber-600 flex items-center justify-center shadow-lg shadow-yellow-900/20">
                        <Zap size={18} className="text-white" fill="currentColor" />
                    </div>
                    <div className="hidden sm:block">
                        <h1 className="font-bold text-lg leading-tight tracking-tight text-white">{TEXTS.appTitle}</h1>
                        <div className="text-[10px] text-zinc-500 font-mono uppercase tracking-wider">{TEXTS.appBadge}</div>
                    </div>
                </div>

                <div className="flex items-center gap-4">
                    {file && (
                        <>
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-black/40 rounded-lg border border-zinc-800">
                                <span className="text-xs text-zinc-500 uppercase font-bold tracking-wider">{TEXTS.levelLabel}</span>
                                <span className={`text-sm font-mono font-bold ${level === 0 ? 'text-zinc-400' : level > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                                    {level > 0 ? `+${level}` : level}
                                </span>
                                {level === 0 && <CheckCircle2 size={12} className="text-zinc-500" />}
                            </div>

                            <div className="w-px h-6 bg-zinc-800" />

                            <GlassButton
                                icon={RotateCcw}
                                onClick={() => handleFile(null)}
                                variant="ghost"
                                className="h-9 px-3 text-xs text-zinc-400 hover:text-white"
                            >
                                重置
                            </GlassButton>
                        </>
                    )}

                    <a href={TEXTS.repoUrl} target="_blank" rel="noreferrer" className="text-zinc-500 hover:text-white transition-colors p-2">
                        <Github size={20} />
                    </a>
                </div>
            </header>

            {/* Main Area */}
            <main className="flex-1 relative flex flex-col items-center justify-center p-4 sm:p-6 min-h-0 z-10">
                <div className="absolute inset-0 opacity-[0.03]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '40px 40px' }} />

                <div className="relative w-full h-full max-w-6xl flex flex-col items-center justify-center">

                    {urls.current && (
                        <div
                            className={`
                  absolute top-0 z-50 px-4 py-1.5 rounded-full border text-xs font-medium backdrop-blur-md cursor-pointer transition-all select-none flex items-center gap-2
                  ${isHolding ? 'bg-indigo-500/20 border-indigo-500/30 text-indigo-300 scale-105' : 'bg-zinc-900/50 border-zinc-700/50 text-zinc-400 hover:text-zinc-200'}
                `}
                            onMouseDown={() => setIsHolding(true)}
                            onMouseUp={() => setIsHolding(false)}
                            onMouseLeave={() => setIsHolding(false)}
                            onTouchStart={() => setIsHolding(true)}
                            onTouchEnd={() => setIsHolding(false)}
                        >
                            {isHolding ? (
                                <> <ArrowRight size={12} /> 显示上一轮状态 </>
                            ) : (
                                <> <Eye size={12} /> {TEXTS.compareTip} </>
                            )}
                        </div>
                    )}

                    {!urls.current ? (
                        <div
                            onClick={() => fileInputRef.current.click()}
                            className="group w-full max-w-xl aspect-[2/1] rounded-3xl border-2 border-dashed border-zinc-800 hover:border-zinc-600 hover:bg-zinc-900/50 flex flex-col items-center justify-center cursor-pointer transition-all duration-300"
                        >
                            <div className="w-20 h-20 rounded-2xl bg-zinc-900 flex items-center justify-center mb-6 shadow-2xl group-hover:scale-110 transition-transform duration-300 border border-zinc-800">
                                <Upload size={32} className="text-zinc-500 group-hover:text-yellow-500 transition-colors" />
                            </div>
                            <h2 className="text-xl font-medium text-zinc-300 mb-2">{TEXTS.dragDrop}</h2>
                            <p className="text-sm text-zinc-500">{TEXTS.dragSub}</p>
                        </div>
                    ) : (
                        <div className="relative w-full h-full flex flex-col items-center justify-center animate-in fade-in zoom-in-95 duration-300">
                            <div
                                onMouseDown={() => setIsHolding(true)}
                                onMouseUp={() => setIsHolding(false)}
                                onMouseLeave={() => setIsHolding(false)}
                                onTouchStart={() => setIsHolding(true)}
                                onTouchEnd={() => setIsHolding(false)}
                                className="relative max-w-full max-h-[calc(100vh-280px)] rounded-lg overflow-hidden shadow-2xl ring-1 ring-white/10 bg-[url('https://grainy-gradients.vercel.app/noise.svg')] cursor-pointer active:scale-[0.99] transition-transform"
                            >
                                <img
                                    src={isHolding && urls.prev ? urls.prev : urls.current}
                                    className="max-w-full max-h-[calc(100vh-280px)] object-contain block select-none"
                                    draggable={false}
                                />
                            </div>
                        </div>
                    )}
                    <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={e => handleFile(e.target.files[0])} />
                </div>
            </main>

            {/* Control Bar */}
            {urls.current && (
                <div
                    className="fixed left-0 right-0 flex justify-center z-40 transition-all duration-300 ease-out pointer-events-none px-4 sm:px-0"
                    style={{ bottom: consoleOpen ? '290px' : '24px' }}
                >
                    <div className="bg-zinc-900/90 backdrop-blur-xl border border-zinc-800 rounded-2xl p-2 sm:px-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 shadow-2xl pointer-events-auto w-full sm:w-auto max-w-md sm:max-w-none">

                        <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
                            <GlassButton
                                onClick={() => runProcess('encrypt')}
                                disabled={isProcessing}
                                variant="primary"
                                className="w-full sm:w-auto sm:min-w-[130px]"
                                icon={isProcessing ? Cpu : Lock}
                            >
                                {isProcessing ? `${Math.round(progress)}%` : TEXTS.btnEncrypt}
                            </GlassButton>

                            <GlassButton
                                onClick={() => runProcess('decrypt')}
                                disabled={isProcessing}
                                variant="normal"
                                className="w-full sm:w-auto sm:min-w-[130px]"
                                icon={Unlock}
                            >
                                {TEXTS.btnDecrypt}
                            </GlassButton>
                        </div>

                        <div className="hidden sm:block w-px h-8 bg-zinc-800" />

                        <a href={urls.current} download={`obfuscated_${Date.now()}.${meta?.realType?.includes('GIF') ? 'gif' : 'png'}`} className="flex">
                            <GlassButton icon={Download} variant="ghost" className="w-full sm:w-auto px-3 hover:bg-zinc-800 justify-center">
                                {TEXTS.btnSave}
                            </GlassButton>
                        </a>

                    </div>
                </div>
            )}

            {/* Console */}
            {urls.current && (
                <LogDrawer
                    logs={logs}
                    visible={consoleOpen}
                    setVisible={setConsoleOpen}
                    fileMeta={meta}
                    progress={progress}
                    status={status}
                />
            )}
        </div>
    );
}