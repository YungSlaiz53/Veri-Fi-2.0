import 'dotenv/config';
import { defineConfig } from 'hardhat/config';
import hardhatToolboxViem from '@nomicfoundation/hardhat-toolbox-viem';

const deployerKey = (process.env.DEPLOYER_PRIVATE_KEY || '').trim();
const hasValidKey = /^(0x)?[0-9a-fA-F]{64}$/.test(deployerKey);
const normalizedKey = hasValidKey
  ? deployerKey.startsWith('0x')
    ? deployerKey
    : `0x${deployerKey}`
  : undefined;

const celoSepoliaRpc =
  (process.env.CELO_SEPOLIA_RPC_URL || '').trim() ||
  'https://forno.celo-sepolia.celo-testnet.org';
const celoMainnetRpc =
  (process.env.CELO_MAINNET_RPC_URL || '').trim() ||
  'https://forno.celo.org';

export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: {
    version: '0.8.28',
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: true,
    },
  },
  paths: {
    sources: './contracts',
    tests: './test/contracts',
    cache: './cache',
    artifacts: './artifacts',
  },
  networks: {
    hardhat: {
      type: 'edr-simulated',
      chainId: 31337,
    },
    localhost: {
      type: 'http',
      url: 'http://127.0.0.1:8545',
      chainId: 31337,
    },
    celoSepolia: {
      type: 'http',
      url: celoSepoliaRpc,
      chainId: 11142220,
      accounts: normalizedKey ? [normalizedKey] : [],
    },
    celoMainnet: {
      type: 'http',
      url: celoMainnetRpc,
      chainId: 42220,
      accounts: normalizedKey ? [normalizedKey] : [],
    },
  },
});
