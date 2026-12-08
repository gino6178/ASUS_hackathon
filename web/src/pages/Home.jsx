import Welcome from "./Welcome.jsx";
import Dash from "./Dash.jsx";
import { useMe } from "../player/me.js";

// Home: nobody yet, the front page (Welcome; Log in at its top right opens Entry at #/login); a guest with a sample player or a
// signed-in player, their dashboard (pages/Dash.jsx), with the chat one tap away (問教練).
export default function Home() {
  const me = useMe();
  if (me.mode === "loading") return <div className="page home"><div className="home-skel" aria-hidden="true" /></div>;
  if (me.mode === "none") return <Welcome />;
  return <Dash />;
}
