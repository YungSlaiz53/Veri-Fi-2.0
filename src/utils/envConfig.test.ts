import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CELO_NETWORKS,
  isValidEvmAddress,
  resolveVeriFiEnvConfig,
} from './envConfig';

describe('Veri-Fi Celo Environment Resolver', () => {
  it('activates simulated Celo adapter cleanly when contract addresses are unset', () => {
    const resolved = resolveVeriFiEnvConfig({});
    assert.equal(resolved.publicConfig.edition, 'Celo Edition');
    assert.equal(resolved.publicConfig.celoAdapterMode, 'simulated');
    assert.equal(resolved.publicConfig.networkKey, 'simulated');
    assert.equal(resolved.publicConfig.chainId, CELO_NETWORKS.celo_sepolia.chainId);
    assert.equal(resolved.publicConfig.demoMode, true);
    assert.equal(resolved.publicConfig.services.escrowContract.configured, false);
    assert.equal(resolved.publicConfig.services.geminiAi.mode, 'demo_offline');
  });

  it('activates live Celo Sepolia configuration when valid EVM addresses are provided', () => {
    const resolved = resolveVeriFiEnvConfig({
      DEMO_MODE: 'false',
      CELO_NETWORK: 'celo_sepolia',
      CELO_ESCROW_CONTRACT_ADDRESS: '0x1111111111111111111111111111111111111111',
      CELO_CHALLENGE_MANAGER_ADDRESS: '0x2222222222222222222222222222222222222222',
      CELO_AGENT_REGISTRY_ADDRESS: '0x3333333333333333333333333333333333333333',
      CELO_PREDICTION_MARKET_ADDRESS: '0x4444444444444444444444444444444444444444',
      CELO_TREASURY_ADDRESS: '0x5555555555555555555555555555555555555555',
      GEMINI_API_KEY: 'test-gemini-key',
    });

    assert.equal(resolved.publicConfig.celoAdapterMode, 'live');
    assert.equal(resolved.publicConfig.networkKey, 'celo_sepolia');
    assert.equal(resolved.publicConfig.chainId, 11142220);
    assert.equal(resolved.publicConfig.demoMode, false);
    assert.equal(resolved.publicConfig.services.escrowContract.configured, true);
    assert.equal(resolved.publicConfig.services.agentRegistry.configured, true);
    assert.equal(resolved.publicConfig.services.predictionMarket.configured, true);
    assert.equal(resolved.publicConfig.services.geminiAi.mode, 'live_gemini');
  });

  it('supports Celo Mainnet (42220) selection when configured and rejects malformed EVM addresses', () => {
    assert.equal(isValidEvmAddress('0x1111111111111111111111111111111111111111'), true);
    assert.equal(isValidEvmAddress('not-an-address'), false);

    const resolved = resolveVeriFiEnvConfig({
      CELO_NETWORK: 'celo_mainnet',
      CELO_ESCROW_CONTRACT_ADDRESS: 'invalid',
      CELO_CHALLENGE_MANAGER_ADDRESS: '0x2222222222222222222222222222222222222222',
    });
    assert.equal(resolved.publicConfig.chainId, 42220);
    assert.equal(resolved.publicConfig.celoAdapterMode, 'simulated');
  });
});
