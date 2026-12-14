import { Toasts } from './components/ui';
import { useRoute } from './lib/router';
import { Home } from './screens/Home';
import { HostScreen } from './screens/HostScreen';
import { PlayScreen } from './screens/PlayScreen';
import { TvScreen } from './screens/TvScreen';

export function App() {
  const route = useRoute();
  return (
    <>
      {route.name === 'home' && <Home />}
      {route.name === 'host' && <HostScreen key={route.code} code={route.code} />}
      {route.name === 'tv' && <TvScreen key={route.code} code={route.code} />}
      {route.name === 'play' && <PlayScreen key={route.code} code={route.code} />}
      <Toasts />
    </>
  );
}
