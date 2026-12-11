interface Viewport {
  width: number;
  height: number;
}

interface PdfPage {
  getViewport(options: { scale: number }): Viewport;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: Viewport }): {
    promise: Promise<void>;
    cancel(): void;
  };
}

interface PdfDocument {
  numPages: number;
  getPage(page: number): Promise<PdfPage>;
}

interface PdfLibrary {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: { url: string; isEvalSupported: boolean }): { promise: Promise<PdfDocument> };
}

let libraryPromise: Promise<PdfLibrary> | undefined;

function loadLibrary() {
  libraryPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/official-assets/pdfjs/pdf.min.js';
    script.onload = () => {
      const library = (window as typeof window & { pdfjsLib?: PdfLibrary }).pdfjsLib;
      if (!library) {
        reject(new Error('PDF library unavailable'));
        return;
      }
      library.GlobalWorkerOptions.workerSrc = '/official-assets/pdfjs/pdf.worker.min.js';
      resolve(library);
    };
    script.onerror = () => reject(new Error('PDF library unavailable'));
    document.head.append(script);
  });
  return libraryPromise;
}

export async function mountDocumentViewer(block: HTMLElement) {
  const pdfUrl = block.dataset.pdfUrl;
  const viewer = block.querySelector<HTMLElement>('.epsv-viewer');
  const canvas = block.querySelector<HTMLCanvasElement>('.epsv-canvas');
  const context = canvas?.getContext('2d');
  const loading = block.querySelector<HTMLElement>('.epsv-loading');
  const error = block.querySelector<HTMLElement>('.epsv-error');
  if (!pdfUrl?.startsWith('/official-assets/') || !viewer || !canvas || !context) return;

  const revealError = () => {
    if (loading) loading.style.display = 'none';
    if (error) error.style.display = 'flex';
  };

  try {
    const library = await loadLibrary();
    const doc = await library.getDocument({ url: pdfUrl, isEvalSupported: false }).promise;
    let pageNumber = 1;
    let zoom = Number(block.dataset.initialZoom) || 1;
    let sequence = 0;
    let activeRender: ReturnType<PdfPage['render']> | undefined;

    const button = (name: string) => block.querySelector<HTMLButtonElement>(`.epsv-${name}`);
    const previous = button('prev');
    const next = button('next');
    const zoomIn = button('zoom-in');
    const zoomOut = button('zoom-out');
    const fullScreen = button('fullscreen');

    const render = async () => {
      const turn = ++sequence;
      activeRender?.cancel();
      const page = await doc.getPage(pageNumber);
      if (turn !== sequence) return;
      const viewport = page.getViewport({ scale: (viewer.clientWidth / page.getViewport({ scale: 1 }).width) * zoom });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const renderTask = page.render({ canvasContext: context, viewport });
      activeRender = renderTask;
      try {
        await renderTask.promise;
      } catch {
        if (turn === sequence) revealError();
        return;
      }
      if (turn !== sequence) return;

      if (loading) loading.style.display = 'none';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Página ${pageNumber} de ${doc.numPages}`);
      const pageCurrent = block.querySelector('.epsv-page-current');
      const pageTotal = block.querySelector('.epsv-page-total');
      const zoomLabel = block.querySelector('.epsv-zoom-level');
      if (pageCurrent) pageCurrent.textContent = String(pageNumber);
      if (pageTotal) pageTotal.textContent = String(doc.numPages);
      if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
      if (previous) previous.disabled = pageNumber <= 1;
      if (next) next.disabled = pageNumber >= doc.numPages;
      if (zoomIn) zoomIn.disabled = zoom >= 3;
      if (zoomOut) zoomOut.disabled = zoom <= 0.25;
    };

    previous?.addEventListener('click', () => { pageNumber = Math.max(1, pageNumber - 1); void render(); });
    next?.addEventListener('click', () => { pageNumber = Math.min(doc.numPages, pageNumber + 1); void render(); });
    zoomIn?.addEventListener('click', () => { zoom = Math.min(3, zoom * 1.25); void render(); });
    zoomOut?.addEventListener('click', () => { zoom = Math.max(0.25, zoom / 1.25); void render(); });
    fullScreen?.addEventListener('click', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void block.requestFullscreen().catch(() => {});
    });

    let width = viewer.clientWidth;
    new ResizeObserver(() => {
      if (width === viewer.clientWidth) return;
      width = viewer.clientWidth;
      void render();
    }).observe(viewer);
    await render();
  } catch {
    revealError();
  }
}
