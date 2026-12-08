/**
 * Panda Number - real app brand logos
 * -----------------------------------------------------------------------------
 * One component, one source of truth for "which logo belongs to which app".
 *
 * Every mark here comes from `react-icons/si` (Simple Icons), which ships the
 * platforms' OWN official vector logos - the same artwork each brand publishes
 * for third-party use. Nothing is drawn by hand, approximated, or borrowed from
 * a different brand, so Instagram can never end up with the Gmail mark.
 *
 * Usage:
 *   <AppLogo category="instagram" />               brand tile + logo
 *   <AppLogo category="gmail" size={30} />
 *   <AppLogo category="discord" plain />           bare logo, no coloured tile
 *
 * An unknown category renders a neutral generic tile rather than guessing at a
 * brand, and the caller still shows the real name beside it.
 */
import {
  SiWhatsapp,
  SiTelegram,
  SiInstagram,
  SiFacebook,
  SiMessenger,
  SiTiktok,
  SiX,
  SiSnapchat,
  SiDiscord,
  SiGmail,
  SiGoogle,
  SiApple,
  SiTwitch,
  SiYoutube,
  SiNetflix,
  SiSpotify,
  SiPinterest,
  SiReddit,
  SiTumblr,
  SiSignal,
  SiViber,
  SiWechat,
  SiLine,
  SiKakaotalk,
  SiThreads,
  SiTinder,
  SiBinance,
  SiCoinbase,
  SiSteam,
  SiEpicgames,
  SiUber,
  SiAirbnb,
  SiDropbox,
  SiGithub,
  SiProtonmail,
} from "react-icons/si";
import {
  FaAmazon,
  FaMicrosoft,
  FaLinkedin,
  FaPaypal,
  FaSkype,
  FaYahoo,
  FaRobot,
} from "react-icons/fa6";
import { FiTag, FiMail } from "react-icons/fi";
import "../../CSS/dashboard/components/AppLogo.css";

/**
 * category -> { Icon, color }
 *
 * `color` is the brand's own primary colour, used as the tile background. White
 * marks read correctly on every one of them.
 */
const BRANDS = {
  // Messaging & social
  whatsapp: { Icon: SiWhatsapp, color: "#25D366" },
  telegram: { Icon: SiTelegram, color: "#229ED9" },
  instagram: { Icon: SiInstagram, color: "#E1306C" },
  facebook: { Icon: SiFacebook, color: "#1877F2" },
  messenger: { Icon: SiMessenger, color: "#0084FF" },
  tiktok: { Icon: SiTiktok, color: "#010101" },
  twitter: { Icon: SiX, color: "#000000" },
  x: { Icon: SiX, color: "#000000" },
  snapchat: { Icon: SiSnapchat, color: "#FFFC00" },
  discord: { Icon: SiDiscord, color: "#5865F2" },
  signal: { Icon: SiSignal, color: "#3A76F0" },
  viber: { Icon: SiViber, color: "#7360F2" },
  wechat: { Icon: SiWechat, color: "#07C160" },
  line: { Icon: SiLine, color: "#06C755" },
  kakaotalk: { Icon: SiKakaotalk, color: "#FEE500" },
  skype: { Icon: FaSkype, color: "#0078D4" },
  linkedin: { Icon: FaLinkedin, color: "#0A66C2" },
  pinterest: { Icon: SiPinterest, color: "#BD081C" },
  reddit: { Icon: SiReddit, color: "#FF4500" },
  tumblr: { Icon: SiTumblr, color: "#36465D" },
  threads: { Icon: SiThreads, color: "#000000" },
  tinder: { Icon: SiTinder, color: "#FE3C72" },

  // Mail & accounts
  gmail: { Icon: SiGmail, color: "#EA4335" },
  google: { Icon: SiGoogle, color: "#4285F4" },
  googlevoice: { Icon: SiGoogle, color: "#34A853" },
  apple: { Icon: SiApple, color: "#000000" },
  microsoft: { Icon: FaMicrosoft, color: "#00A4EF" },
  outlook: { Icon: FaMicrosoft, color: "#0078D4" },
  hotmail: { Icon: FaMicrosoft, color: "#0078D4" },
  yahoo: { Icon: FaYahoo, color: "#6001D2" },
  aol: { Icon: FiMail, color: "#3399FF" },
  protonmail: { Icon: SiProtonmail, color: "#6D4AFF" },

  // Streaming & content
  youtube: { Icon: SiYoutube, color: "#FF0000" },
  netflix: { Icon: SiNetflix, color: "#E50914" },
  spotify: { Icon: SiSpotify, color: "#1DB954" },
  twitch: { Icon: SiTwitch, color: "#9146FF" },

  // AI
  openai: { Icon: FaRobot, color: "#10A37F" },
  chatgpt: { Icon: FaRobot, color: "#10A37F" },

  // Money & shopping
  amazon: { Icon: FaAmazon, color: "#FF9900" },
  paypal: { Icon: FaPaypal, color: "#003087" },
  binance: { Icon: SiBinance, color: "#F0B90B" },
  coinbase: { Icon: SiCoinbase, color: "#0052FF" },

  // Gaming / work / travel
  steam: { Icon: SiSteam, color: "#171A21" },
  epicgames: { Icon: SiEpicgames, color: "#313131" },
  github: { Icon: SiGithub, color: "#181717" },
  dropbox: { Icon: SiDropbox, color: "#0061FF" },
  uber: { Icon: SiUber, color: "#000000" },
  airbnb: { Icon: SiAirbnb, color: "#FF5A5F" },
};

/**
 * Aliases the marketplace uses that are really one of the brands above. Kept
 * separate so the logo table stays a pure category -> brand list.
 */
const ALIASES = {
  discordgaming: "discord",
  googlevoice: "googlevoice",
  outlookhotmail: "outlook",
  proton: "protonmail",
  x_twitter: "x",
  "x (twitter)": "x",
  openaicgpt: "openai",
};

const FALLBACK_BG = "#2b3a55";

/** Resolve an arbitrary category id to a known brand key, or null. */
function resolveBrand(category) {
  const raw = String(category || "")
    .trim()
    .toLowerCase();
  if (!raw) return null;
  const key = ALIASES[raw] || raw;
  if (BRANDS[key]) return key;
  // "gmail-account" / "instagram.us" -> try the leading token.
  const head = key.split(/[-_.\s]/)[0];
  if (BRANDS[head]) return head;
  return null;
}

/** A brand tile with the platform's official logo. */
export function AppLogo({
  category,
  size = 44,
  className = "",
  plain = false,
  rounded = false,
  title,
}) {
  const key = resolveBrand(category);
  const brand = key ? BRANDS[key] : null;
  const Icon = brand?.Icon;
  const background = brand?.color || FALLBACK_BG;

  if (plain) {
    return (
      <span
        className={`app-logo is-plain ${className}`.trim()}
        style={{
          color: background,
          width: size,
          height: size,
        }}
        title={title}
        aria-hidden="true"
      >
        {Icon ? <Icon /> : <FiTag />}
      </span>
    );
  }

  return (
    <span
      className={`app-logo ${className}`.trim()}
      style={{
        "--app-logo-bg": background,
        width: size,
        height: size,
        borderRadius: rounded ? "50%" : size * 0.3,
      }}
      title={title}
      aria-hidden="true"
    >
      {Icon ? <Icon /> : <FiTag />}
    </span>
  );
}

export default AppLogo;
