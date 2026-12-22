// O que o Folga sabe dizer sobre os programas mais comuns. O que não está aqui fica como "você decide".
// `re` casa com nome, editor e comando do item.

/** Proteção do PC e do banco: nunca se sugere desligar, e o Folga não desliga. */
const SECURITY = /(windows|microsoft) ?defender|microsoft\.6365217ce6eb4|securityhealth|\bavast|\bavg\b|avira|kaspersky|\beset\b|bitdefender|norton|symantec|mcafee|trellix|malwarebytes|sophos|trend ?micro|crowdstrike|sentinel ?(one|agent)|panda security|f-secure|withsecure|webroot|cylance|cortex xdr|forti(client|net|tray|edr)|check ?point|zonealarm|comodo|emsisoft|\bwarsaw\b|topaz ofd|gas tecnologia|diebold|trusteer|carbon ?black|huntress|bitlocker/i;

const DRIVER = /realtek|rtk(aud|bt)|nvidia|igfx|intel(\(r\))? (graphics|driver|management|rapid|dynamic|wireless|proset)|\bamd\b|advanced micro devices|synaptics|\belan\b|dolby|\bdts\b|conexant|qualcomm|mediatek|broadcom|nahimic|driverstore/i;

const APPS = [
  [/steam\.exe/i, 'Steam', 'Loja e biblioteca de jogos.', 'A Steam abre quando você clicar nela ou em um jogo. As atualizações dos jogos esperam até lá.'],
  [/epicgames|epic games/i, 'Epic Games Launcher', 'Loja e biblioteca de jogos da Epic.', 'Ele abre quando você for jogar. As atualizações dos jogos esperam até lá.'],
  [/ea desktop|ealauncher|electronic arts/i, 'EA app', 'Loja e biblioteca de jogos da EA.', 'Ele abre quando você for jogar. As atualizações dos jogos esperam até lá.'],
  [/ubisoft|upc\.exe/i, null, 'Loja e biblioteca de jogos da Ubisoft.', 'Ele abre quando você for jogar.'],
  [/battle\.net/i, 'Battle.net', 'Loja e biblioteca de jogos da Blizzard.', 'Ele abre quando você for jogar.'],
  [/gog ?galaxy/i, 'GOG Galaxy', 'Loja e biblioteca de jogos da GOG.', 'Ele abre quando você for jogar.'],
  [/riot ?client/i, 'Riot Client', 'Abre os jogos da Riot.', 'Ele abre quando você for jogar.'],
  [/gamingapp|xbox\.app/i, null, 'Aplicativo do Xbox no PC.', 'Ele abre quando você for jogar.'],
  [/discord/i, 'Discord', 'Conversa por voz e texto.', 'Você só recebe chamadas e avisos depois de abrir o Discord.'],
  [/spotify/i, 'Spotify', 'Música.', 'O Spotify abre quando você quiser ouvir.'],
  [/telegram/i, 'Telegram', 'Conversa por texto.', 'Você só recebe mensagens no PC depois de abrir o Telegram.'],
  [/whatsapp/i, 'WhatsApp', 'Conversa por texto e voz.', 'Você só recebe mensagens no PC depois de abrir o WhatsApp.'],
  [/ms-?teams/i, 'Microsoft Teams', 'Reuniões e conversa de trabalho.', 'Você só recebe chamadas e avisos no PC depois de abrir o Teams.'],
  [/slack/i, 'Slack', 'Conversa de trabalho.', 'Você só recebe avisos no PC depois de abrir o Slack.'],
  [/zoom/i, null, 'Reuniões por vídeo.', 'O Zoom abre quando você entrar em uma reunião.'],
  [/skype/i, 'Skype', 'Chamadas de voz e vídeo.', 'Você só recebe chamadas depois de abrir o Skype.'],
  [/docker desktop/i, 'Docker Desktop', 'Roda contêineres para desenvolvimento.', 'Os contêineres só sobem depois que você abrir o Docker.'],
  [/chrome\.exe.*no-startup-window|googlechromeautolaunch/i, 'Google Chrome', 'Deixa o navegador pronto em segundo plano.', 'A primeira abertura do Chrome fica um pouco mais lenta.'],
  [/msedge\.exe|microsoftedgeautolaunch/i, 'Microsoft Edge', 'Deixa o navegador pronto em segundo plano.', 'A primeira abertura do Edge fica um pouco mais lenta.'],
  [/windowsterminal/i, 'Terminal do Windows', 'Janela de comandos.', 'O Terminal abre quando você quiser.'],
  [/officehub/i, null, 'Atalho para o Microsoft 365 e o Copilot.', 'Ele abre quando você clicar.'],
  [/itunes/i, null, 'Percebe quando um iPhone é ligado ao PC.', 'O iTunes não abre sozinho ao ligar o iPhone.'],
  [/adobe.*(updater|gc ?invoker|creative cloud|acrotray)|creative cloud/i, null, 'Auxiliar dos programas da Adobe.', 'Os programas da Adobe continuam funcionando; as atualizações esperam você abrir um deles.'],
];

const SYNC = [
  [/onedrive\.exe|onedrivelauncher|onedrive\.sync/i, 'OneDrive', 'Sincroniza seus arquivos com a nuvem da Microsoft.', 'Seus arquivos param de sincronizar até você abrir o OneDrive.'],
  [/googledrivefs/i, 'Google Drive', 'Sincroniza seus arquivos com a nuvem do Google.', 'Seus arquivos param de sincronizar até você abrir o Google Drive.'],
  [/dropbox/i, 'Dropbox', 'Sincroniza seus arquivos com a nuvem.', 'Seus arquivos param de sincronizar até você abrir o Dropbox.'],
  [/openvpn/i, null, 'Conexão segura (VPN) com outra rede.', 'A VPN só conecta depois que você abrir o programa.'],
  [/tailscale/i, null, 'Rede privada entre os seus aparelhos.', 'Este PC pode ficar fora da rede privada até você abrir o Tailscale.'],
  [/chrome remote desktop|chromoting/i, null, 'Acesso a este PC de longe.', 'Você deixa de conseguir acessar este PC de longe.'],
  [/yourphone|crossdevice/i, null, 'Liga o celular ao PC.', 'Avisos e fotos do celular não aparecem no PC até você abrir o aplicativo.'],
];

const pack = (list, advice) => list.map(([re, name, what, effect]) => ({ re, name, what, effect, advice }));
const KNOWN = [...pack(APPS, 'optional'), ...pack(SYNC, 'yours')];

const UPDATER = /updater|\bupdate service|serviço de atualização/i;

export function isSecurity(text) { return SECURITY.test(text); }

/** Devolve { name, what, effect, advice } com null no que não se sabe. */
export function describe(text) {
  if (isSecurity(text)) return { name: null, what: 'Protege este PC.', effect: 'O PC ficaria sem essa proteção. Deixe ligado.', advice: 'security' };
  const k = KNOWN.find((x) => x.re.test(text));
  if (k) return k;
  if (DRIVER.test(text)) return { name: null, what: 'Acompanha uma peça do PC, como som, vídeo ou rede.', effect: 'Algum recurso dessa peça pode parar de funcionar. Na dúvida, deixe ligado.', advice: 'keep' };
  if (UPDATER.test(text)) return { name: null, what: 'Procura atualizações de um programa.', effect: 'O programa pode ficar desatualizado, inclusive em correções de segurança.', advice: 'keep' };
  return { name: null, what: null, effect: null, advice: 'yours' };
}
