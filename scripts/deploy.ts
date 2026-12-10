import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { network } from 'hardhat';

async function main() {
  const connection = await network.connect();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const walletClients = await viem.getWalletClients();

  if (walletClients.length === 0) {
    throw new Error(
      'No deployer wallet available. Set DEPLOYER_PRIVATE_KEY in .env when deploying to celoSepolia or celoMainnet.'
    );
  }

  const deployer = walletClients[0];
  const treasuryAddress =
    (process.env.CELO_TREASURY_ADDRESS || '').trim() || deployer.account.address;
  const chainId = await publicClient.getChainId();

  console.log(`Deploying VERI-FI Celo contracts on chainId=${chainId} with ${deployer.account.address}`);
  console.log(`Treasury address: ${treasuryAddress}`);

  const agentRegistry = await viem.deployContract('VeriFiAgentRegistry', [
    deployer.account.address,
  ]);
  const escrow = await viem.deployContract('VeriFiEscrow', [
    deployer.account.address,
    treasuryAddress as `0x${string}`,
  ]);
  const challengeManager = await viem.deployContract('VeriFiChallengeManager', [
    deployer.account.address,
    escrow.address,
    agentRegistry.address,
  ]);
  const predictionMarket = await viem.deployContract('VeriFiPredictionMarket', [
    deployer.account.address,
    treasuryAddress as `0x${string}`,
  ]);

  await escrow.write.bindChallengeManager([challengeManager.address], {
    account: deployer.account,
  });
  await agentRegistry.write.setChallengeManager([challengeManager.address], {
    account: deployer.account,
  });

  const feeBpsRaw = Number(process.env.APP_FEE_BPS || '200');
  if (Number.isFinite(feeBpsRaw) && feeBpsRaw >= 0 && feeBpsRaw <= 500 && feeBpsRaw !== 200) {
    await challengeManager.write.setFeeBps([feeBpsRaw], { account: deployer.account });
  }

  const manifest = {
    chainId,
    deployedAt: new Date().toISOString(),
    deployer: deployer.account.address,
    treasury: treasuryAddress,
    contracts: {
      VeriFiAgentRegistry: agentRegistry.address,
      VeriFiEscrow: escrow.address,
      VeriFiChallengeManager: challengeManager.address,
      VeriFiPredictionMarket: predictionMarket.address,
    },
  };

  console.log('\nDeployment manifest:');
  console.log(JSON.stringify(manifest, null, 2));

  const outDir = path.resolve(process.cwd(), 'deployments');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `chain-${chainId}.json`);
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`\nSaved deployment manifest to ${outPath}`);
}

main().catch((err) => {
  console.error('Deployment failed:', err);
  process.exit(1);
});
