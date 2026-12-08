import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./theme.css";
import "./app.css";
import "./match.css";
import "./account.css";
import "./home.css";
// data-first overrides, one file per page group (last, so they win)
import "./dense/mine.css";
import "./dense/match.css";
import "./dense/report.css";
import "./dense/coaches.css";
// the sports-broadcast skin, last of all
import "./skin.css";

createRoot(document.getElementById("root")).render(<App />);
