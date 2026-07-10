import { LoadingScreen } from '@/components/ui/states';

// The NavigationGate in _layout redirects away from here based on auth state.
export default function Index() {
  return <LoadingScreen />;
}
