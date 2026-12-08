import { useMe, chooseGuest } from "./me.js";
import { SAMPLE_PLAYERS } from "./catalog.js";
import { useT, initial } from "./ui.jsx";
import { go } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import SocialLogin from "../components/SocialLogin.jsx";

// The first thing on the welcome page: sign up, sign in, or look around as one of the sample players.
export function StartPanel({ compact = false, guestOnly = false }) {
  const [t] = useT(), me = useMe();
  if (me.mode === "guest" || me.mode === "user") {
    return (
      <div className="start">
        <a className="btn primary big" href="#/"><Icon name="home" size={20} />{t({ en: "Go to my home", zh: "前往我的首頁" })}</a>
      </div>
    );
  }
  return (
    <div className={`start ${compact ? "compact" : ""}`} data-tour="start">
      {!guestOnly && <div className="start-acct">
        <a className="btn primary big" href="#/account?mode=up">{t({ en: "Create a free account", zh: "免費建立帳號" })}</a>
        <a className="btn ghost big" href="#/account">{t({ en: "Sign in", zh: "登入" })}</a>
      </div>}
      {!guestOnly && <SocialLogin next="#/" />}
      {!guestOnly && <p className="start-or"><span>{t({ en: "or try a sample player", zh: "或試用範例選手" })}</span></p>}
      <ul className="start-players">
        {SAMPLE_PLAYERS.map((p) => (
          <li key={p.name}>
            <button type="button" className={`pick ${p.best ? "best" : ""}`} onClick={() => { chooseGuest(p.name); go(""); }}>
              <i aria-hidden="true">{initial(p.name)}</i>
              <span><b>{p.name}</b><em>{t(p.note)}</em></span>
              {p.best && <small>{t({ en: "Best start", zh: "推薦" })}</small>}
              <Icon name="next" size={18} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
