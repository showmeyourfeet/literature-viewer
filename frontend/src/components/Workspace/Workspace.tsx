import { Allotment } from 'allotment';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { PdfPane } from '@/components/Pdf/PdfPane';
import { ChatPane } from '@/components/Chat/ChatPane';

export function Workspace() {
  const orientation = useLayoutStore((s) => s.orientation);
  const swapped = useLayoutStore((s) => s.swapped);
  const sizes = useLayoutStore((s) => s.sizes);
  const setSizes = useLayoutStore((s) => s.setSizes);

  const first = swapped ? <ChatPane /> : <PdfPane />;
  const second = swapped ? <PdfPane /> : <ChatPane />;

  return (
    <div className="h-full overflow-hidden rounded-xl2 border border-ink-100 bg-paper shadow-sheet">
      <Allotment
        vertical={orientation === 'vertical'}
        defaultSizes={sizes}
        onChange={setSizes}
        proportionalLayout
      >
        <Allotment.Pane minSize={320}>{first}</Allotment.Pane>
        <Allotment.Pane minSize={320}>{second}</Allotment.Pane>
      </Allotment>
    </div>
  );
}
