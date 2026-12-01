import { Router } from "express";

export const widgetRouter: Router = Router();

/** Script que o cliente cola no site: `<script src=".../widget.js" data-bot="slug" defer></script>` */
function scriptDoWidget(urlApp: string): string {
  return `(function(){
  var tag=document.currentScript;if(!tag)return;
  var slug=tag.getAttribute("data-bot");if(!slug||!/^[a-z0-9]{6,20}$/.test(slug))return;
  var app=${JSON.stringify(urlApp)};
  var cor=/^#[0-9a-fA-F]{6}$/.test(tag.getAttribute("data-cor")||"")?tag.getAttribute("data-cor"):"#4f7cff";
  var aberto=false;
  var botao=document.createElement("button");
  botao.type="button";botao.setAttribute("aria-label","Abrir conversa");
  botao.style.cssText="position:fixed;right:20px;bottom:20px;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;z-index:2147483646;background:"+cor+";color:#fff;font-size:26px;box-shadow:0 6px 20px rgba(0,0,0,.28)";
  botao.textContent="\\u{1F4AC}";
  var quadro=document.createElement("iframe");
  quadro.title="Conversa";quadro.setAttribute("allow","clipboard-write");
  quadro.style.cssText="position:fixed;right:20px;bottom:88px;width:min(380px,calc(100vw - 40px));height:min(560px,calc(100vh - 120px));border:0;border-radius:16px;z-index:2147483646;box-shadow:0 12px 40px rgba(0,0,0,.35);display:none;background:#fff";
  botao.onclick=function(){
    aberto=!aberto;
    if(aberto&&!quadro.src)quadro.src=app+"/b/"+encodeURIComponent(slug)+"?embed=1";
    quadro.style.display=aberto?"block":"none";
    botao.textContent=aberto?"\\u2715":"\\u{1F4AC}";
  };
  document.body.appendChild(quadro);document.body.appendChild(botao);
})();`;
}

widgetRouter.get("/widget.js", (_req, res) => {
  const urlApp = (process.env.WEB_PUBLIC_URL ?? process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173").replace(/\/$/, "");
  res.type("application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.send(scriptDoWidget(urlApp));
});
