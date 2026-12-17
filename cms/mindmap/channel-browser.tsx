import { createRoot } from 'react-dom/client';
import ChannelManager from './channel/ChannelManager';
import './channel-manager.css';
import './channel-modal.css';

export function mountChannelManager(host: HTMLElement, options: Parameters<typeof ChannelManager>[0]) {
  const root = createRoot(host);
  root.render(<ChannelManager {...options} />);
  return () => root.unmount();
}
