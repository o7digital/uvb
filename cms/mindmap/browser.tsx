import {createRoot} from 'react-dom/client';
import Workspace,{type WorkspaceOptions} from './Workspace';
export function mountMindMap(host:HTMLElement,options:WorkspaceOptions){const root=createRoot(host);root.render(<Workspace {...options}/>);return {destroy:()=>root.unmount()};}
