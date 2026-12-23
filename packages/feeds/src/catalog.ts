import type { AssetClass, Instrument, VenueId } from '@plumb/core';
import { SMALLER } from './smaller.ts';

/**
 * Names, sectors and approximate supplies. Live rankings take supply and market cap from CoinGecko; the figures
 * here only fill in when it cannot be reached, and the UI marks those market caps as estimates.
 *
 * base | CoinGecko id | name | sectors | circulating, millions | maximum, millions (blank: none)
 */
const CRYPTO = `
BTC|bitcoin|Bitcoin|Layer 1,Store of value|20.12|21
ETH|ethereum|Ethereum|Layer 1|122.3|
USDT|tether|Tether|Stablecoin|169900|
USDC|usd-coin|USDC|Stablecoin|68990|
BNB|binancecoin|BNB|Layer 1,Exchange|131.5|200
XRP|ripple|XRP|Layer 1,Payments|63750|100000
SOL|solana|Solana|Layer 1|596.5|
TRX|tron|TRON|Layer 1,Payments|95100|
HYPE|hyperliquid|Hyperliquid|Layer 1,Exchange|235.2|1000
ZEC|zcash|Zcash|Privacy|17.1|21
LEO|leo-token|LEO Token|Exchange|919.9|
DOGE|dogecoin|Dogecoin|Meme|157200|
USDS|usds|USDS|Stablecoin|7530|
XMR|monero|Monero|Privacy|18.85|
LINK|chainlink|Chainlink|Infrastructure|778.1|1000
WBT|whitebit|WhiteBIT Coin|Exchange|118.5|400
USDE|ethena-usde|Ethena USDe|Stablecoin|4810|
ADA|cardano|Cardano|Layer 1|37620|45000
DAI|dai|Dai|Stablecoin|4232|
XLM|stellar|Stellar|Layer 1,Payments|35740|
BCH|bitcoin-cash|Bitcoin Cash|Layer 1,Payments|20.13|21
CC|canton-network|Canton|Layer 1,Real-world assets|40270|
LTC|litecoin|Litecoin|Layer 1,Payments|77.96|84
RLUSD|ripple-usd|Ripple USD|Stablecoin|3100|
XAUT|tether-gold|Tether Gold|Real-world assets|0.809|
NEAR|near|NEAR Protocol|Layer 1,AI|1315|
USDG|global-dollar|Global Dollar|Stablecoin|2583|
UNI|uniswap|Uniswap|DeFi|605.5|1000
AVAX|avalanche-2|Avalanche|Layer 1|447.1|720
PYUSD|paypal-usd|PayPal USD|Stablecoin|2458|
SUI|sui|Sui|Layer 1|4160|10000
GRAM|the-open-network|Gram (Toncoin)|Layer 1|2928|
HBAR|hedera-hashgraph|Hedera|Layer 1|44350|50000
USD1|usd1-wlfi|USD1|Stablecoin|1976|
SHIB|shiba-inu|Shiba Inu|Meme|589200000|
TAO|bittensor|Bittensor|AI|11.73|21
U|united-stables|United Stables|Stablecoin|1794|
QNT|quant-network|Quant|Infrastructure|14.56|14.61
CRO|crypto-com-chain|Cronos|Layer 1,Exchange|53180|100000
OKB|okb|OKB|Exchange|21|21
PEPE|pepe|Pepe|Meme|420700000|420700000
ENA|ethena|Ethena|DeFi|13590|15000
PAXG|pax-gold|PAX Gold|Real-world assets|0.4333|
USDD|usdd|USDD|Stablecoin|1474|
VVV|venice-token|Venice Token|AI|49.69|
AAVE|aave|Aave|DeFi|15.45|16
JST|just|JUST|DeFi|8018|9900
BFUSD|bfusd|BFUSD|Stablecoin|1320|
HTX|htx-dao|HTX DAO|Exchange|888800000|1000000000
MORPHO|morpho|Morpho|DeFi|710.2|1000
SKY|sky|Sky|DeFi|23240|23460
ASTER|aster-2|Aster|Exchange,DeFi|2530|8000
ALGO|algorand|Algorand|Layer 1|9088|10000
DOT|polkadot|Polkadot|Layer 1|1718|2100
WLD|worldcoin-wld|Worldcoin|AI|3853|10000
PUMP|pump-fun|Pump.fun|Meme,Exchange|347700|1000000
BGB|bitget-token|Bitget Token|Exchange|700|2000
ICP|internet-computer|Internet Computer|Layer 1,AI|559.9|
ETC|ethereum-classic|Ethereum Classic|Layer 1|159.4|210.7
ARB|arbitrum|Arbitrum|Layer 2|7205|10000
GT|gatechain-token|Gate|Exchange|117|138.1
ONDO|ondo-finance|Ondo|Real-world assets|4869|10000
JUP|jupiter-exchange-solana|Jupiter|DeFi|3402|10000
NIGHT|midnight-3|Midnight|Privacy|16610|24000
MNT|mantle|Mantle|Layer 2|3312|6219
LIT|lighter|Lighter|Exchange,DeFi|268.2|1000
PI|pi-network|Pi Network|Layer 1|11500|100000
KAS|kaspa|Kaspa|Layer 1|27870|28700
POL|polygon-ecosystem-token|POL|Layer 2|10670|
RENDER|render-token|Render|AI,Infrastructure|556.3|644.2
EURC|euro-coin|EURC|Stablecoin|490.4|
ATOM|cosmos|Cosmos|Layer 1,Infrastructure|548.6|
NEXO|nexo|NEXO|DeFi|1000|1000
TUSD|true-usd|TrueUSD|Stablecoin|494.5|
INJ|injective-protocol|Injective|Layer 1,DeFi|100|
CAKE|pancakeswap-token|PancakeSwap|DeFi|316.4|400
STRK|starknet|Starknet|Layer 2|8076|
ZRO|layerzero|LayerZero|Infrastructure|655.4|1000
BTT|bittorrent|BitTorrent|Storage|968400000|990000000
FIL|filecoin|Filecoin|Storage|862.1|
DASH|dash|Dash|Privacy,Payments|12.87|18.92
VET|vechain|VeChain|Layer 1|85990|86710
FLR|flare-networks|Flare|Layer 1|88160|
KCS|kucoin-shares|KuCoin|Exchange|139.7|
STX|blockstack|Stacks|Layer 2|1892|
ETHFI|ether-fi|Ether.fi|DeFi|998.5|1000
DRV|derive|Derive|DeFi|1063|1500
RAY|raydium|Raydium|DeFi|270.1|555
PYTH|pyth-network|Pyth Network|Infrastructure|7875|10000
APT|aptos|Aptos|Layer 1|895.3|2100
AERO|aero|Aero|DeFi,Exchange|794.7|
BSV|bitcoin-cash-sv|Bitcoin SV|Layer 1,Payments|20.13|21
TRUMP|official-trump|Official Trump|Meme|368.6|1000
FDUSD|first-digital-usd|First Digital USD|Stablecoin|253.5|
SUN|sun-token|Sun Token|DeFi|19210|19900
TIA|celestia|Celestia|Infrastructure|1001|
SPX|spx6900|SPX6900|Meme|931|1000
GRASS|grass|Grass|AI,Infrastructure|733.9|1000
LFRAX|frax|Legacy Frax Dollar|Stablecoin|219|
CRV|curve-dao-token|Curve DAO|DeFi|1597|3030
STABLE|stable-2|Stable|Layer 1,Payments|18000|100000
MON|monad|Monad|Layer 1|25980|
SEI|sei-network|Sei|Layer 1|6738|10000
LUNC|terra-luna|Terra Luna Classic|Layer 1|5522000|
XTZ|tezos|Tezos|Layer 1|1105|
BEAM|beam-2|Beam|Gaming|57490|57490
SENT|sentient|Sentient|AI|7238|34360
VIRTUAL|virtual-protocol|Virtuals Protocol|AI|658.4|1000
FET|fetch-ai|Artificial Superintelligence Alliance|AI|2312|2714
PENGU|pudgy-penguins|Pudgy Penguins|Meme|58390|88890
GNO|gnosis|Gnosis|DeFi,Infrastructure|2.64|3
WLFI|world-liberty-financial|World Liberty Financial|DeFi|26670|100000
BONK|bonk|Bonk|Meme|87990000|88000000
KAIA|kaia|Kaia|Layer 1|6493|
LDO|lido-dao|Lido DAO|DeFi|822.9|1000
FF|falcon-finance-ff|Falcon Finance|DeFi|3749|10000
PENDLE|pendle|Pendle|DeFi|174.2|
CFX|conflux-token|Conflux|Layer 1|5263|
GRT|the-graph|The Graph|Infrastructure|11100|
RUNE|thorchain|THORChain|DeFi|328.6|353.7
FLOKI|floki|FLOKI|Meme|9642000|20000000
OP|optimism|Optimism|Layer 2|2291|4295
KITE|kite-2|Kite|AI|2391|10000
GEOD|geodnet|Geodnet|Infrastructure|753.5|1000
DCR|decred|Decred|Layer 1,Payments|17.74|21
AR|arweave|Arweave|Storage|65.65|66
SOON|soon-2|SOON|Layer 2|664.8|
JASMY|jasmycoin|JasmyCoin|Infrastructure|49440|50000
ENS|ethereum-name-service|Ethereum Name Service|Infrastructure|42.28|100
UB|unibase|Unibase|AI|1625|10000
IOTA|iota|IOTA|Layer 1|4810|
XPL|plasma|Plasma|Layer 1,Payments|4989|
USELESS|useless-3|Useless Coin|Meme|999.9|1000
THETA|theta-token|Theta Network|Infrastructure|1000|1000
S|sonic-3|Sonic|Layer 1|4382|
AKT|akash-network|Akash Network|AI,Infrastructure|301|388.5
WIF|dogwifcoin|dogwifhat|Meme|998.9|998.9
KMNO|kamino|Kamino|DeFi|6278|10000
XCN|chain-2|Onyxcoin|Infrastructure|39580|68890
TWT|trust-wallet-token|Trust Wallet|Infrastructure|416.6|
NEO|neo|Neo|Layer 1|70.53|
DBR|debridge|deBridge|Infrastructure|6532|10000
COMP|compound-governance-token|Compound|DeFi|10|10
TRAC|origintrail|OriginTrail|Infrastructure|447.3|500
FLUID|instadapp|Fluid|DeFi|83.7|100
A|vaulta|Vaulta|Layer 1|1688|2100
BAT|basic-attention-token|Basic Attention|Infrastructure|1496|1500
AXS|axie-infinity|Axie Infinity|Gaming|176|270
MANA|decentraland|Decentraland|Gaming|1958|
XEC|ecash|eCash|Layer 1,Payments|20130000|21000000
MET|meteora|Meteora|DeFi|573.4|1000
JTO|jito-governance-token|Jito|DeFi|552.3|
SAND|the-sandbox|The Sandbox|Gaming|2938|3000
EIGEN|eigenlayer|EigenCloud|Infrastructure|1070|
EGLD|elrond-erd-2|MultiversX|Layer 1|31.45|
GMX|gmx|GMX|DeFi|10.75|13.25
ZK|zksync|ZKsync|Layer 2|11620|21000
1INCH|1inch|1inch|DeFi|1422|1500
CHZ|chiliz|Chiliz|Gaming|10670|
SNX|havven|Synthetix|DeFi|581|
CKB|nervos-network|Nervos Network|Layer 2|50140|
FARTCOIN|fartcoin|Fartcoin|Meme|999.9|1000
IMX|immutable-x|Immutable|Layer 2,Gaming|904.5|2000
APE|apecoin|ApeCoin|Gaming|1000|1000
MINA|mina-protocol|Mina|Privacy,Layer 1|1294|
DYDX|dydx-chain|dYdX|DeFi|846.1|1000
W|wormhole|Wormhole|Infrastructure|6956|10000
FRAX|frax-share|Frax|DeFi|115.8|143
GALA|gala|Gala|Gaming|52310|
KSM|kusama|Kusama|Layer 1|19.35|
ZETA|zetachain|ZetaChain|Layer 1|1753|2100
KAVA|kava|Kava|Layer 1,DeFi|1083|
ROSE|oasis-network|Oasis|Privacy,Layer 1|8164|10000
NOT|notcoin|Notcoin|Meme,Gaming|99430|102500
BERA|berachain-bera|Berachain|Layer 1,DeFi|382|
FLOW|flow|Flow|Layer 1,Gaming|1711|
ZIL|zilliqa|Zilliqa|Layer 1|19510|21000
`;

/**
 * Stocks, funds, indices and commodities that trade as perpetual contracts. base | name | class | sector
 * Where a coin has the same ticker, the coin keeps it and the company carries `.STOCK`.
 */
const TRADFI = `
NVDA|NVIDIA|stock|Semiconductors
TSLA|Tesla|stock|Consumer
AAPL|Apple|stock|Technology
MSFT|Microsoft|stock|Technology
GOOGL|Alphabet|stock|Technology
AMZN|Amazon|stock|Consumer
META|Meta Platforms|stock|Technology
AMD|AMD|stock|Semiconductors
INTC|Intel|stock|Semiconductors
MU|Micron|stock|Semiconductors
AVGO|Broadcom|stock|Semiconductors
TSM|TSMC|stock|Semiconductors
ORCL|Oracle|stock|Technology
COIN|Coinbase|stock|Crypto equities
MSTR|Strategy|stock|Crypto equities
HOOD|Robinhood|stock|Crypto equities
CRCL|Circle|stock|Crypto equities
PLTR|Palantir|stock|Technology
SPY|S&P 500 ETF|index|Index
QQQ|Nasdaq-100 ETF|index|Index
XAU|Gold|commodity|Metals
XAG|Silver|commodity|Metals
XPT|Platinum|commodity|Metals
XPD|Palladium|commodity|Metals
COPPER|Copper|commodity|Metals
CL|WTI crude oil|commodity|Energy
BZ|Brent crude oil|commodity|Energy
NATGAS|Natural gas|commodity|Energy
ALAB|Astera Labs|stock|Semiconductors
AMAT|Applied Materials|stock|Semiconductors
ARM|Arm|stock|Semiconductors
ASML|ASML|stock|Semiconductors
AXTI|AXT|stock|Semiconductors
CBRS|Cerebras|stock|Semiconductors
COHR|Coherent|stock|Semiconductors
CRDO|Credo Technology|stock|Semiconductors
CXMT|ChangXin Memory|stock|Semiconductors
GIGADEV|GigaDevice|stock|Semiconductors
HANMI|Hanmi Semiconductor|stock|Semiconductors
KIOXIA|Kioxia|stock|Semiconductors
KLAC|KLA|stock|Semiconductors
LRCX|Lam Research|stock|Semiconductors
MPWR|Monolithic Power Systems|stock|Semiconductors
MRVL|Marvell|stock|Semiconductors
ON|onsemi|stock|Semiconductors
QCOM|Qualcomm|stock|Semiconductors
SAMSUNG|Samsung Electronics|stock|Semiconductors
SIMO|Silicon Motion|stock|Semiconductors
SKHYNIX|SK Hynix|stock|Semiconductors
SNDK|Sandisk|stock|Semiconductors
TER|Teradyne|stock|Semiconductors
TSEM|Tower Semiconductor|stock|Semiconductors
TXN|Texas Instruments|stock|Semiconductors
UMC|United Microelectronics|stock|Semiconductors
ADI.STOCK|Analog Devices|stock|Semiconductors
AAOI|Applied Optoelectronics|stock|Semiconductors
AEHR|Aehr Test Systems|stock|Semiconductors
POET|POET Technologies|stock|Semiconductors
VICR|Vicor|stock|Semiconductors
ANTHROPIC|Anthropic|stock|Technology
OPENAI|OpenAI|stock|Technology
MOONSHOT|Moonshot AI|stock|Technology
MINIMAX|MiniMax|stock|Technology
ZHIPU|Zhipu AI|stock|Technology
ACN|Accenture|stock|Technology
ADBE|Adobe|stock|Technology
APP|AppLovin|stock|Technology
BIDU|Baidu|stock|Technology
CIEN|Ciena|stock|Technology
CRM|Salesforce|stock|Technology
CRWV|CoreWeave|stock|Technology
CRWD|CrowdStrike|stock|Technology
CSCO|Cisco|stock|Technology
DDOG|Datadog|stock|Technology
DELL|Dell|stock|Technology
FLEX|Flex|stock|Technology
GLW|Corning|stock|Technology
GTLB|GitLab|stock|Technology
HPE|Hewlett Packard Enterprise|stock|Technology
IBM|IBM|stock|Technology
INFQ|Infleqtion|stock|Technology
INTU|Intuit|stock|Technology
IONQ|IonQ|stock|Technology
KBLAMINATES|Kingboard Laminates|stock|Technology
LENOVO|Lenovo|stock|Technology
LGELECTRONICS|LG Electronics|stock|Technology
LITE|Lumentum|stock|Technology
MDB|MongoDB|stock|Technology
MURATA|Murata|stock|Technology
NAVER|Naver|stock|Technology
NBIS|Nebius|stock|Technology
NET|Cloudflare|stock|Technology
NOK|Nokia|stock|Technology
NOW|ServiceNow|stock|Technology
OKTA|Okta|stock|Technology
OUST|Ouster|stock|Technology
PANW|Palo Alto Networks|stock|Technology
PENG|Penguin Solutions|stock|Technology
QNT.STOCK|Quantinuum|stock|Technology
SHOP|Shopify|stock|Technology
SMCI|Super Micro Computer|stock|Technology
SNOW|Snowflake|stock|Technology
SNPS|Synopsys|stock|Technology
SOFTBANK|SoftBank|stock|Technology
TEAM|Atlassian|stock|Technology
TENCENT|Tencent|stock|Technology
TTMI|TTM Technologies|stock|Technology
TWLO|Twilio|stock|Technology
WDC|Western Digital|stock|Technology
ZHONGJI|Zhongji Innolight|stock|Technology
ZM|Zoom|stock|Technology
BB.STOCK|BlackBerry|stock|Technology
APLD|Applied Digital|stock|Technology
CGNX|Cognex|stock|Technology
AMC|AMC Entertainment|stock|Consumer
BILI|Bilibili|stock|Consumer
BYD|BYD|stock|Consumer
COST|Costco|stock|Consumer
CVNA|Carvana|stock|Consumer
DIS|Disney|stock|Consumer
DJT|Trump Media|stock|Consumer
DKNG|DraftKings|stock|Consumer
GME|GameStop|stock|Consumer
GPRO|GoPro|stock|Consumer
HYUNDAI|Hyundai Motor|stock|Consumer
JD|JD.com|stock|Consumer
KO|Coca-Cola|stock|Consumer
KUAISHOU|Kuaishou|stock|Consumer
LI|Li Auto|stock|Consumer
MCD|McDonald’s|stock|Consumer
MEITUAN|Meituan|stock|Consumer
MELI|MercadoLibre|stock|Consumer
NFLX|Netflix|stock|Consumer
NIO|NIO|stock|Consumer
NKE|Nike|stock|Consumer
OURA|Oura|stock|Consumer
PDD|PDD Holdings|stock|Consumer
PEP|PepsiCo|stock|Consumer
POPMART|Pop Mart|stock|Consumer
RDDT|Reddit|stock|Consumer
RIVN|Rivian|stock|Consumer
RUM|Rumble|stock|Consumer
SHEIN|Shein|stock|Consumer
SONY|Sony|stock|Consumer
TTWO|Take-Two|stock|Consumer
WEN|Wendy’s|stock|Consumer
WMT|Walmart|stock|Consumer
XIAOMI|Xiaomi|stock|Consumer
BAC|Bank of America|stock|Finance
BRKB|Berkshire Hathaway|stock|Finance
BX|Blackstone|stock|Finance
GS|Goldman Sachs|stock|Finance
IBKR|Interactive Brokers|stock|Finance
JPM|JPMorgan Chase|stock|Finance
PYPL|PayPal|stock|Finance
SOFI|SoFi|stock|Finance
V|Visa|stock|Finance
ABBV|AbbVie|stock|Health
AMGN|Amgen|stock|Health
GILD|Gilead|stock|Health
HIMS|Hims & Hers|stock|Health
ILMN|Illumina|stock|Health
ISRG|Intuitive Surgical|stock|Health
JNJ|Johnson & Johnson|stock|Health
LLY|Eli Lilly|stock|Health
MRK|Merck|stock|Health
MRNA|Moderna|stock|Health
NVO|Novo Nordisk|stock|Health
OSCR|Oscar Health|stock|Health
PFE|Pfizer|stock|Health
TEM|Tempus AI|stock|Health
TWST|Twist Bioscience|stock|Health
UNH|UnitedHealth|stock|Health
WUXIBIO|WuXi Biologics|stock|Health
BE|Bloom Energy|stock|Energy
CEG|Constellation Energy|stock|Energy
EQT|EQT|stock|Energy
FLNC|Fluence Energy|stock|Energy
GEV|GE Vernova|stock|Energy
OKLO|Oklo|stock|Energy
OXY|Occidental Petroleum|stock|Energy
SMR|NuScale Power|stock|Energy
VST|Vistra|stock|Energy
XOM|ExxonMobil|stock|Energy
ASTS|AST SpaceMobile|stock|Industry
CATERPILLAR|Caterpillar|stock|Industry
CRML|Critical Metals|stock|Industry
FLY|Firefly Aerospace|stock|Industry
GE|GE Aerospace|stock|Industry
LUNR|Intuitive Machines|stock|Industry
MP|MP Materials|stock|Industry
ONDS|Ondas|stock|Industry
RDW|Redwire|stock|Industry
RKLB|Rocket Lab|stock|Industry
ROK|Rockwell Automation|stock|Industry
SPCX|SpaceX|stock|Industry
UNITREE|Unitree Robotics|stock|Industry
USAR|USA Rare Earth|stock|Industry
VRT|Vertiv|stock|Industry
BMNR|BitMine|stock|Crypto equities
CYPH|Cypherpunk Technologies|stock|Crypto equities
FWDI|Forward Industries|stock|Crypto equities
HUT|Hut 8|stock|Crypto equities
IREN|IREN|stock|Crypto equities
MARA|MARA|stock|Crypto equities
PURR.STOCK|Hyperliquid Strategies|stock|Crypto equities
RIOT|Riot Platforms|stock|Crypto equities
SECZ|Securitize|stock|Crypto equities
STRC|Strategy preferred stock|stock|Crypto equities
US500|S&P 500|index|Index
US100|Nasdaq-100|index|Index
JP225|Nikkei 225|index|Index
KR200|KOSPI 200|index|Index
IWM|Russell 2000 ETF|index|Index
VT|World stocks ETF|index|Index
EWJ|Japan stocks ETF|index|Index
EWY|South Korea stocks ETF|index|Index
EWZ|Brazil stocks ETF|index|Index
EWZS|Brazil small companies ETF|index|Index
EWT|Taiwan stocks ETF|index|Index
EIDO|Indonesia stocks ETF|index|Index
KWEB|China internet ETF|index|Index
SMH|Semiconductor ETF (VanEck)|index|Funds
SOXX|Semiconductor ETF (iShares)|index|Funds
XBI|Biotech ETF|index|Funds
XLE|Energy stocks ETF|index|Funds
XLF|Bank stocks ETF|index|Funds
XLV|Health stocks ETF|index|Funds
SHLD|Defense technology ETF|index|Funds
URNM|Uranium miners ETF|index|Funds
USO|US oil fund|index|Funds
BWET|Tanker freight ETF|index|Funds
IBIT|iShares Bitcoin Trust|index|Funds
BITO|Bitcoin futures ETF|index|Funds
TLT|Long US Treasuries ETF|index|Funds
UVXY|Volatility, 1.5× ETF|index|Funds
AMDL|AMD, 2× long|index|Leveraged funds
NVDL|NVIDIA, 2× long|index|Leveraged funds
NVD|NVIDIA, 2× short|index|Leveraged funds
TSLL|Tesla, 2× long|index|Leveraged funds
MSTU|Strategy, 2× long|index|Leveraged funds
MUU|Micron, 2× long|index|Leveraged funds
MVLL|Marvell, 2× long|index|Leveraged funds
SOXL|Semiconductors, 3× long|index|Leveraged funds
SOXS|Semiconductors, 3× short|index|Leveraged funds
TQQQ|Nasdaq-100, 3× long|index|Leveraged funds
SQQQ|Nasdaq-100, 3× short|index|Leveraged funds
KORU|South Korea, 3× long|index|Leveraged funds
TMF|Long US Treasuries, 3× long|index|Leveraged funds
CSOPSKHYNIX2L|SK Hynix, 2× long|index|Leveraged funds
CSOPSAMSUNG2L|Samsung, 2× long|index|Leveraged funds
H100|NVIDIA H100, per hour|commodity|Computing
`;

export interface CatalogEntry {
  base: string;
  /** Where CoinGecko keeps its figures. For a stock, its own ticker. */
  id: string;
  name: string;
  assetClass: AssetClass;
  sectors: string[];
  circulating: number | null;
  max: number | null;
}

const lines = (s: string) => s.trim().split('\n');

export const CATALOG: readonly CatalogEntry[] = [
  ...lines(CRYPTO).map((l): CatalogEntry => {
    const [base, id, name, sectors, circulating, max] = l.split('|') as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    return {
      base,
      id,
      name,
      assetClass: 'crypto',
      sectors: sectors.split(','),
      circulating: Number(circulating) * 1e6,
      max: max ? Number(max) * 1e6 : null,
    };
  }),
  ...lines(TRADFI).map((l): CatalogEntry => {
    const [base, name, assetClass, sector] = l.split('|') as [string, string, AssetClass, string];
    return {
      base,
      id: base.toLowerCase(),
      name,
      assetClass,
      sectors: [sector],
      circulating: null,
      max: null,
    };
  }),
];

/** Only names, because nobody looks up the supply of 600 small coins by hand. */
export const SMALLER_COINS: readonly CatalogEntry[] = lines(SMALLER).map((l) => {
  const [base, id, name] = l.split('|') as [string, string, string];
  return {
    base,
    id,
    name,
    assetClass: base === 'EUR' ? 'currency' : tokenClass(id),
    sectors: [],
    circulating: null,
    max: null,
  };
});

/** Shares and funds that trade as tokens say so in their CoinGecko id, for example `apple-xstock`. */
export function tokenClass(id: string): AssetClass {
  if (/tokenized-etf/.test(id)) return 'index';
  return /stock/.test(id) ? 'stock' : 'crypto';
}

const BY_BASE = new Map([...SMALLER_COINS, ...CATALOG].map((c) => [c.base, c]));
const TOKENS = new Set(SMALLER_COINS.filter((c) => c.assetClass !== 'crypto').map((c) => c.base));
const BY_ID = new Map(
  [...SMALLER_COINS, ...CATALOG.filter((c) => c.assetClass === 'crypto')]
    .filter((c) => c.id)
    .map((c) => [c.id, c]),
);
export const catalogEntry = (base: string): CatalogEntry | undefined => BY_BASE.get(base);
export const catalogById = (id: string): CatalogEntry | undefined => BY_ID.get(id);
/** Undefined for what CoinGecko does not list. */
export const coinGeckoId = (base: string): string | undefined => {
  const id = BY_BASE.get(base)?.id;
  return id && BY_ID.has(id) ? id : undefined;
};

/** What some venues call an asset that is listed above under another name, by kind. */
const ALIASES: Record<string, string> = {
  'crypto:AIGENSYN': 'AI',
  'crypto:BEAMX': 'BEAM',
  'crypto:BTTC': 'BTT',
  'crypto:CARD': 'CARDS',
  'crypto:CGLD': 'CELO',
  'crypto:CORECHAIN': 'CORE',
  'crypto:COSMOSDYDX': 'DYDX',
  'crypto:EDGEX': 'EDGE',
  'crypto:JUPITER': 'JUP',
  'crypto:LIGHTER': 'LIT',
  'crypto:MANTLE': 'MNT',
  'crypto:QUANT': 'QNT',
  'crypto:TON': 'GRAM',
  'commodity:NG': 'NATGAS',
  'commodity:XCU': 'COPPER',
};

/** Tickers that stand for one coin on this exchange and for another one everywhere else. */
const OWN_TICKERS: Partial<Record<VenueId, Record<string, string>>> = {
  binance: { AI: 'SLEEPLESSAI' },
  coinbase: { EDGE: 'DEFINITIVE', UP: 'SUPERFORM' },
};

/**
 * One name per asset, whatever a venue calls it. Tickers are not enough for that: `QNT` is the coin Quant on one
 * exchange and the company Quantinuum on another, and adding up the two would be wrong everywhere. The one that is
 * listed above keeps the ticker, and the other carries its kind.
 */
export function assetOf(
  ticker: string,
  assetClass: AssetClass = 'crypto',
  venue?: VenueId,
): Pick<Instrument, 'base' | 'assetClass'> {
  const name = (venue && OWN_TICKERS[venue]?.[ticker]) ?? ALIASES[`${assetClass}:${ticker}`] ?? ticker;
  const holder = BY_BASE.get(name)?.assetClass;
  // Venues list tokens that stand for a share among their coins.
  if (assetClass === 'crypto' && TOKENS.has(name)) return { base: name, assetClass: holder };
  if (assetClass === 'crypto') return { base: holder && holder !== 'crypto' ? `${name}.COIN` : name };
  const marked = `${name}.${assetClass.toUpperCase()}`;
  const base = holder === 'crypto' || BY_BASE.has(marked) ? marked : name;
  // Venues file funds and indices under stocks. The list knows better.
  return { base, assetClass: BY_BASE.get(base)?.assetClass ?? assetClass };
}
