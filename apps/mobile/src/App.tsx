import { useState } from 'react';
import LibraryScreen from './library/LibraryScreen';
import MindmapScreen from './mindmap/MindmapScreen';
import MobilePlayer from './player/MobilePlayer';
import PlayerProbe from './player/PlayerProbe';

type MobileTab = 'library' | 'map' | 'player';

const TABS: Array<{ id: MobileTab; label: string }> = [
  { id: 'library', label: '文库' },
  { id: 'map', label: '导图' },
  { id: 'player', label: '播放' },
];

export default function App() {
  const [tab, setTab] = useState<MobileTab>('library');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [probeOpen, setProbeOpen] = useState(false);

  const openNote = (id: string) => {
    setActiveId(id);
    setProbeOpen(false);
    setTab('map');
  };

  const selectTab = (next: MobileTab) => {
    setProbeOpen(false);
    setTab(next);
  };

  return (
    <main className="mobile-shell">
      <div className="mobile-stage">
        {probeOpen ? (
          <PlayerProbe onBack={() => setProbeOpen(false)} />
        ) : tab === 'library' ? (
          <LibraryScreen
            activeId={activeId}
            revision={revision}
            onOpen={openNote}
            onCreated={openNote}
          />
        ) : tab === 'map' ? (
          <MindmapScreen
            noteId={activeId}
            onBack={() => selectTab('library')}
            onSaved={() => setRevision((value) => value + 1)}
          />
        ) : (
          <MobilePlayer onProbe={() => setProbeOpen(true)} />
        )}
      </div>
      <nav className="mobile-tabbar" aria-label="主导航">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={tab === item.id && !probeOpen ? 'page' : undefined}
            onClick={() => selectTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </main>
  );
}
