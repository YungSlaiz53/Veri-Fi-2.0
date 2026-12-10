import { createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { celoMainnetChain, celoSepoliaChain, hardhatLocalChain } from './celo';

export const wagmiConfig = createConfig({
  chains: [celoSepoliaChain, celoMainnetChain, hardhatLocalChain],
  connectors: [injected()],
  transports: {
    [celoSepoliaChain.id]: http('https://forno.celo-sepolia.celo-testnet.org'),
    [celoMainnetChain.id]: http('https://forno.celo.org'),
    [hardhatLocalChain.id]: http('http://127.0.0.1:8545'),
  },
});
