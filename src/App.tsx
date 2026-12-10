import { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { VeriFiProvider, useVeriFi } from './lib/store';
import { wagmiConfig } from './lib/wagmi';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastContainer } from './components/ToastContainer';
import { LandingPage } from './components/LandingPage';
import { AppShell } from './components/AppShell';
import { isRecoverableWalletExtensionRejection } from './utils/walletErrors';

const queryClient = new QueryClient();

function VeriFiRoot() {
  const { authMode } = useVeriFi();
  return (
    <>
      {authMode === 'unauthenticated' ? <LandingPage /> : <AppShell />}
      <ToastContainer />
    </>
  );
}

export default function App() {
  useEffect(() => {
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (isRecoverableWalletExtensionRejection(event.reason)) {
        event.preventDefault();
      }
    };
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <VeriFiProvider>
            <VeriFiRoot />
          </VeriFiProvider>
        </ErrorBoundary>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
