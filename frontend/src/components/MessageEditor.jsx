import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Eye, X, Image, Video, Mic, FileText, Send, Upload } from 'lucide-react'
import { validateTelegramHtml } from '../lib/htmlValidator'

function renderTelegramHtml(t) {
  if (!t) return ''
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gs, '<strong>$1</strong>')
    .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gs, '<em>$1</em>')
    .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gs, '<u>$1</u>')
    .replace(/&lt;s&gt;(.*?)&lt;\/s&gt;/gs, '<s>$1</s>')
    .replace(/&lt;code&gt;(.*?)&lt;\/code&gt;/gs, '<code style="background:rgba(255,255,255,0.08);padding:1px 6px;border-radius:4px;font-family:var(--mono);font-size:12px">$1</code>')
    .replace(/\n/g, '<br/>')
}

// ── Emoji Data (965 emojis com busca em português) ────────────────────────────
// Formato: [emoji, categoria_icon, keywords]
// Total: 965 emojis
const EMOJI_DATA = [
  // ── Rostos ──
  ["😀","😀","sorriso feliz alegre grinning"],
  ["😃","😀","sorriso olhos grandes"],
  ["😄","😀","sorriso gargalhada"],
  ["😁","😀","sorriso dentes alegria"],
  ["😆","😀","rindo muito feliz"],
  ["😅","😀","suor aliviado nervoso"],
  ["😂","😀","choro rindo lol"],
  ["🤣","😀","rolando rindo chão"],
  ["😊","😀","feliz envergonhado suave"],
  ["😇","😀","anjo inocente feliz"],
  ["🥰","😀","apaixonado corações"],
  ["😍","😀","apaixonado olhos coração"],
  ["🤩","😀","estrelas olhos impressionado"],
  ["😘","😀","beijo amor"],
  ["😗","😀","beijo"],
  ["☺️","😀","feliz tranquilo"],
  ["😚","😀","beijo fechado"],
  ["😙","😀","beijo sorrindo"],
  ["🥲","😀","chorando sorrindo"],
  ["😋","😀","gostoso delicia língua"],
  ["😛","😀","língua fora brincando"],
  ["😜","😀","piscando língua"],
  ["🤪","😀","louco doido"],
  ["😝","😀","língua olhos fechados"],
  ["🤑","😀","dinheiro rico cifrão"],
  ["🤗","😀","abraço feliz"],
  ["🤭","😀","surpresa cobrindo boca"],
  ["🤫","😀","silêncio shhh segredo"],
  ["🤔","😀","pensando dúvida"],
  ["🤐","😀","boca fechada zíper"],
  ["😐","😀","neutro sem expressão"],
  ["😑","😀","irritado tedioso"],
  ["😶","😀","sem boca silêncio"],
  ["😏","😀","sorriso malicioso"],
  ["😒","😀","insatisfeito chateado"],
  ["🙄","😀","olhos virando tédio"],
  ["😬","😀","tenso constrangido"],
  ["🤥","😀","mentiroso nariz comprido"],
  ["😌","😀","aliviado tranquilo"],
  ["😔","😀","triste pensativo"],
  ["😪","😀","sonolento cansado"],
  ["🤤","😀","babando querendo"],
  ["😴","😀","dormindo zzz sono"],
  ["😷","😀","máscara doente gripado"],
  ["🤒","😀","doente termômetro"],
  ["🤕","😀","machucado curativo cabeça"],
  ["🤢","😀","enjoado náusea verde"],
  ["🤮","😀","vomitando enjoado"],
  ["🤧","😀","espirro lenço resfriado"],
  ["🥵","😀","quente calor suado"],
  ["🥶","😀","frio gelado"],
  ["🥴","😀","tonto bêbado zonzo"],
  ["😵","😀","tonto estrelas"],
  ["🤯","😀","cabeça explodindo chocado"],
  ["🤠","😀","cowboy chapéu"],
  ["🥳","😀","festa aniversário celebração"],
  ["😎","😀","óculos escuro legal"],
  ["🤓","😀","nerd óculos inteligente"],
  ["🧐","😀","monóculo investigando"],
  ["😕","😀","confuso preocupado"],
  ["😟","😀","preocupado angustiado"],
  ["🙁","😀","triste levemente"],
  ["☹️","😀","triste descontente"],
  ["😮","😀","surpreso boca aberta"],
  ["😯","😀","surpreso quieto"],
  ["😲","😀","chocado espantado"],
  ["😳","😀","corado surpreso"],
  ["🥺","😀","implorar olhos arregalados"],
  ["😦","😀","preocupado boca aberta"],
  ["😧","😀","angustiado"],
  ["😨","😀","com medo assustado"],
  ["😰","😀","suando medo ansioso"],
  ["😥","😀","aliviado triste"],
  ["😢","😀","chorando triste lágrima"],
  ["😭","😀","chorando muito soluçando"],
  ["😱","😀","gritando medo horror"],
  ["😖","😀","confuso frustrado"],
  ["😣","😀","esforçando sofrendo"],
  ["😞","😀","desapontado"],
  ["😓","😀","suando trabalho difícil"],
  ["😩","😀","cansado exausto"],
  ["😫","😀","muito cansado exausto"],
  ["🥱","😀","bocejando entediado"],
  ["😤","😀","bufando irritado"],
  ["😡","😀","bravo com raiva"],
  ["😠","😀","irritado bravo"],
  ["🤬","😀","xingando palavrão"],
  ["😈","😀","demônio mal sorrindo"],
  ["👿","😀","demônio bravo"],
  ["💀","😀","caveira morte"],
  ["☠️","😀","caveira ossos pirata"],
  ["💩","😀","cocô emoji engraçado"],
  ["🤡","😀","palhaço"],
  ["👹","😀","ogro monstro vermelho"],
  ["👺","😀","goblin monstro"],
  ["👻","😀","fantasma halloween"],
  ["👽","😀","alien extraterrestre"],
  ["👾","😀","alien videogame"],
  ["🤖","😀","robô"],
  // ── Pessoas ──
  ["👋","👋","tchau oi mão acenando"],
  ["🤚","👋","mão stop alto"],
  ["🖐️","👋","mão aberta cinco"],
  ["✋","👋","mão stop alto"],
  ["🖖","👋","vulcano saudação"],
  ["👌","👋","ok perfeito"],
  ["🤌","👋","italiano gesto beleza"],
  ["🤏","👋","pequeno pitada"],
  ["✌️","👋","paz vitória dois"],
  ["🤞","👋","dedos cruzados sorte"],
  ["🤟","👋","amo você rock"],
  ["🤘","👋","rock metal chifre"],
  ["🤙","👋","liga me shaka"],
  ["👈","👋","apontando esquerda"],
  ["👉","👋","apontando direita"],
  ["👆","👋","apontando cima"],
  ["🖕","👋","dedo do meio"],
  ["👇","👋","apontando baixo"],
  ["☝️","👋","um dedo importante"],
  ["👍","👋","joinha aprovado legal"],
  ["👎","👋","não aprovado ruim"],
  ["✊","👋","punho força"],
  ["👊","👋","soco punho"],
  ["🤛","👋","punho esquerda"],
  ["🤜","👋","punho direita"],
  ["👏","👋","palmas parabéns"],
  ["🙌","👋","comemorando mãos levantadas"],
  ["👐","👋","mãos abertas"],
  ["🤲","👋","mãos juntas oração"],
  ["🤝","👋","aperto de mão acordo"],
  ["🙏","👋","obrigado por favor oração"],
  ["✍️","👋","escrevendo assinando"],
  ["💅","👋","unhas vaidade"],
  ["🤳","👋","selfie foto"],
  ["💪","👋","músculo forte braço"],
  ["🦾","👋","braço robótico"],
  ["🦿","👋","perna robótica"],
  ["🦵","👋","perna"],
  ["🦶","👋","pé"],
  ["👂","👋","orelha ouvindo"],
  ["🦻","👋","orelha aparelho"],
  ["👃","👋","nariz cheirando"],
  ["🧠","👋","cérebro inteligência"],
  ["🦷","👋","dente"],
  ["🦴","👋","osso"],
  ["👀","👋","olhos vendo"],
  ["👁️","👋","olho"],
  ["👅","👋","língua"],
  ["👄","👋","boca beijo"],
  ["🫀","👋","coração órgão"],
  ["🫁","👋","pulmão respiração"],
  ["🧬","👋","dna genética"],
  ["👶","👋","bebê criança"],
  ["🧒","👋","criança"],
  ["👦","👋","menino"],
  ["👧","👋","menina"],
  ["🧑","👋","pessoa adulto"],
  ["👱","👋","loiro"],
  ["👨","👋","homem"],
  ["🧔","👋","homem barba"],
  ["👩","👋","mulher"],
  ["🧓","👋","idoso velho"],
  ["👴","👋","avô idoso"],
  ["👵","👋","avó idosa"],
  ["🧙","👋","mago feiticeiro"],
  ["🧝","👋","elfo"],
  ["🧛","👋","vampiro"],
  ["🧟","👋","zumbi"],
  ["🧞","👋","gênio"],
  ["🧜","👋","sereia"],
  ["🧚","👋","fada"],
  ["👮","👋","policial"],
  ["🕵️","👋","detetive"],
  ["💂","👋","guarda"],
  ["🥷","👋","ninja"],
  ["👷","👋","construtor"],
  ["🫅","👋","príncipe"],
  ["🤴","👋","príncipe"],
  ["👸","👋","princesa"],
  ["👼","👋","anjo bebê"],
  ["🤶","👋","mamãe noel"],
  ["🎅","👋","papai noel natal"],
  ["🦸","👋","super herói"],
  ["🦹","👋","vilão"],
  ["🧑‍⚕️","👋","médico saúde"],
  ["🧑‍🏫","👋","professor escola"],
  ["🧑‍🍳","👋","chef cozinheiro"],
  ["🧑‍🌾","👋","fazendeiro"],
  ["🧑‍🔧","👋","mecânico"],
  ["🧑‍💼","👋","empresário"],
  ["🧑‍🎤","👋","cantor artista"],
  ["🧑‍🎨","👋","artista pintor"],
  ["🧑‍✈️","👋","piloto aviação"],
  ["🧑‍🚀","👋","astronauta"],
  ["🧑‍💻","👋","programador computador"],
  ["👫","👋","casal"],
  ["👬","👋","dois homens"],
  ["👭","👋","duas mulheres"],
  ["💑","👋","casal coração"],
  ["👨‍👩‍👧","👋","família"],
  // ── Animais ──
  ["🐶","🐶","cachorro cão"],
  ["🐱","🐶","gato felino"],
  ["🐭","🐶","rato camundongo"],
  ["🐹","🐶","hamster"],
  ["🐰","🐶","coelho"],
  ["🦊","🐶","raposa"],
  ["🐻","🐶","urso"],
  ["🐼","🐶","panda"],
  ["🐨","🐶","coala"],
  ["🐯","🐶","tigre felino"],
  ["🦁","🐶","leão"],
  ["🐮","🐶","vaca boi"],
  ["🐷","🐶","porco"],
  ["🐸","🐶","sapo"],
  ["🐵","🐶","macaco"],
  ["🙈","🐶","não ver macaco"],
  ["🙉","🐶","não ouvir macaco"],
  ["🙊","🐶","não falar macaco"],
  ["🐔","🐶","galinha frango"],
  ["🐧","🐶","pinguim"],
  ["🐦","🐶","pássaro"],
  ["🐤","🐶","pintinho"],
  ["🦆","🐶","pato"],
  ["🦅","🐶","águia"],
  ["🦉","🐶","coruja"],
  ["🦇","🐶","morcego"],
  ["🐺","🐶","lobo"],
  ["🐗","🐶","javali porco selvagem"],
  ["🐴","🐶","cavalo"],
  ["🦄","🐶","unicórnio"],
  ["🐝","🐶","abelha"],
  ["🐛","🐶","lagarta"],
  ["🦋","🐶","borboleta"],
  ["🐌","🐶","caracol"],
  ["🐞","🐶","joaninha"],
  ["🐜","🐶","formiga"],
  ["🦟","🐶","mosquito"],
  ["🦗","🐶","grilo"],
  ["🕷️","🐶","aranha"],
  ["🦂","🐶","escorpião"],
  ["🐢","🐶","tartaruga"],
  ["🐍","🐶","cobra serpente"],
  ["🦎","🐶","lagarto"],
  ["🦖","🐶","dinossauro t-rex"],
  ["🦕","🐶","dinossauro"],
  ["🐙","🐶","polvo"],
  ["🦑","🐶","lula"],
  ["🦐","🐶","camarão"],
  ["🦞","🐶","lagosta"],
  ["🦀","🐶","caranguejo"],
  ["🐡","🐶","peixe baiacu"],
  ["🐟","🐶","peixe"],
  ["🐬","🐶","golfinho"],
  ["🐳","🐶","baleia"],
  ["🦈","🐶","tubarão"],
  ["🐊","🐶","jacaré crocodilo"],
  ["🐅","🐶","tigre"],
  ["🐆","🐶","leopardo"],
  ["🦓","🐶","zebra"],
  ["🦍","🐶","gorila"],
  ["🦧","🐶","orangotango"],
  ["🦣","🐶","mamute"],
  ["🐘","🐶","elefante"],
  ["🦛","🐶","hipopótamo"],
  ["🦏","🐶","rinoceronte"],
  ["🐪","🐶","camelo"],
  ["🦒","🐶","girafa"],
  ["🦘","🐶","canguru"],
  ["🦬","🐶","bisão"],
  ["🐃","🐶","búfalo"],
  ["🐂","🐶","boi"],
  ["🐄","🐶","vaca"],
  ["🐎","🐶","cavalo"],
  ["🐖","🐶","porco"],
  ["🐏","🐶","ovelha"],
  ["🐑","🐶","cordeiro"],
  ["🦙","🐶","lhama"],
  ["🐐","🐶","cabra"],
  ["🦌","🐶","veado cervo"],
  ["🐕","🐶","cachorro"],
  ["🦮","🐶","cão guia"],
  ["🐩","🐶","poodle"],
  ["🦜","🐶","papagaio"],
  ["🦚","🐶","pavão"],
  ["🦩","🐶","flamingo"],
  ["🦢","🐶","cisne"],
  ["🦤","🐶","dodô"],
  ["🐓","🐶","galo"],
  ["🦃","🐶","peru"],
  ["🦦","🐶","lontra"],
  ["🦥","🐶","preguiça"],
  ["🦨","🐶","gambá"],
  ["🦡","🐶","texugo"],
  ["🌸","🐶","flor sakura"],
  ["🌺","🐶","hibisco flor"],
  ["🌻","🐶","girassol"],
  ["🌹","🐶","rosa flor"],
  ["🥀","🐶","flor murcha"],
  ["🌷","🐶","tulipa"],
  ["🌱","🐶","muda planta"],
  ["🌿","🐶","folha planta"],
  ["🍀","🐶","trevo sorte"],
  ["🍃","🐶","folhas"],
  ["🍂","🐶","folha outono"],
  ["🍁","🐶","folha bordo outono"],
  ["🌾","🐶","trigo espiga"],
  ["🌵","🐶","cacto"],
  ["🎋","🐶","bambu"],
  ["🎍","🐶","bambu decoração"],
  ["🌴","🐶","palmeira"],
  ["🌳","🐶","árvore"],
  ["🌲","🐶","pinheiro"],
  ["🌞","🐶","sol sorrindo"],
  ["🌝","🐶","lua cheia sorrindo"],
  ["🌛","🐶","lua crescente"],
  ["🌜","🐶","lua minguante"],
  ["🌚","🐶","lua nova"],
  ["🌕","🐶","lua cheia"],
  ["🌙","🐶","lua crescente noite"],
  ["⭐","🐶","estrela"],
  ["🌟","🐶","estrela brilhante"],
  ["💫","🐶","estrela girando"],
  ["✨","🐶","brilho estrelas"],
  ["🌈","🐶","arco-íris"],
  ["☁️","🐶","nuvem"],
  ["⛅","🐶","nuvem sol parcial"],
  ["🌤️","🐶","sol nuvem"],
  ["🌧️","🐶","chuva"],
  ["⛈️","🐶","tempestade"],
  ["🌩️","🐶","raio tempestade"],
  ["❄️","🐶","neve frio"],
  ["☃️","🐶","boneco de neve"],
  ["⛄","🐶","boneco neve"],
  ["🌊","🐶","onda mar"],
  ["🌀","🐶","furacão ciclone"],
  ["🌪️","🐶","tornado"],
  ["🌫️","🐶","névoa"],
  ["🌬️","🐶","vento"],
  // ── Comida ──
  ["🍎","🍎","maçã vermelha fruta"],
  ["🍊","🍎","laranja fruta"],
  ["🍋","🍎","limão amarelo"],
  ["🍇","🍎","uva fruta"],
  ["🍓","🍎","morango fruta"],
  ["🫐","🍎","mirtilo"],
  ["🍈","🍎","melão fruta"],
  ["🍉","🍎","melancia"],
  ["🍑","🍎","pêssego"],
  ["🍒","🍎","cereja"],
  ["🍍","🍎","abacaxi"],
  ["🥭","🍎","manga"],
  ["🥝","🍎","kiwi"],
  ["🍅","🍎","tomate"],
  ["🫒","🍎","azeitona"],
  ["🥥","🍎","coco"],
  ["🥑","🍎","abacate"],
  ["🍆","🍎","berinjela"],
  ["🥔","🍎","batata"],
  ["🥕","🍎","cenoura"],
  ["🌽","🍎","milho"],
  ["🌶️","🍎","pimenta"],
  ["🫑","🍎","pimentão"],
  ["🥦","🍎","brócolis"],
  ["🧄","🍎","alho"],
  ["🧅","🍎","cebola"],
  ["🥜","🍎","amendoim"],
  ["🍞","🍎","pão"],
  ["🥐","🍎","croissant"],
  ["🥖","🍎","baguete"],
  ["🫓","🍎","pão achatado"],
  ["🥨","🍎","pretzel"],
  ["🧀","🍎","queijo"],
  ["🥚","🍎","ovo"],
  ["🍳","🍎","ovo frito"],
  ["🧈","🍎","manteiga"],
  ["🥞","🍎","panqueca"],
  ["🧇","🍎","waffle"],
  ["🥓","🍎","bacon"],
  ["🥩","🍎","carne"],
  ["🍗","🍎","frango coxinha"],
  ["🍖","🍎","osso carne"],
  ["🌭","🍎","cachorro quente"],
  ["🍔","🍎","hamburguer"],
  ["🍟","🍎","batata frita"],
  ["🍕","🍎","pizza"],
  ["🫔","🍎","wrap torta"],
  ["🌮","🍎","taco"],
  ["🌯","🍎","wrap"],
  ["🥙","🍎","pita recheado"],
  ["🧆","🍎","falafel"],
  ["🥚","🍎","ovo"],
  ["🍜","🍎","macarrão ramen"],
  ["🍝","🍎","espaguete macarrão"],
  ["🍛","🍎","curry arroz"],
  ["🍣","🍎","sushi"],
  ["🍱","🍎","bento box"],
  ["🍤","🍎","camarão frito"],
  ["🍙","🍎","onigiri arroz"],
  ["🍚","🍎","arroz"],
  ["🍘","🍎","biscoito arroz"],
  ["🍥","🍎","fishcake"],
  ["🥮","🍎","mooncake"],
  ["🍢","🍎","oden"],
  ["🧁","🍎","cupcake doce"],
  ["🍰","🍎","bolo fatia"],
  ["🎂","🍎","bolo aniversário"],
  ["🍮","🍎","pudim"],
  ["🍭","🍎","pirulito doce"],
  ["🍬","🍎","bala doce"],
  ["🍫","🍎","chocolate"],
  ["🍿","🍎","pipoca cinema"],
  ["🍩","🍎","rosquinha donut"],
  ["🍪","🍎","biscoito cookie"],
  ["🌰","🍎","castanha"],
  ["🥜","🍎","amendoim"],
  ["🍦","🍎","sorvete casquinha"],
  ["🍧","🍎","raspadinha"],
  ["🍨","🍎","sorvete"],
  ["🥧","🍎","torta"],
  ["🧃","🍎","suco caixinha"],
  ["🥤","🍎","refrigerante copo"],
  ["🧋","🍎","bubble tea"],
  ["☕","🍎","café"],
  ["🍵","🍎","chá"],
  ["🧉","🍎","erva mate"],
  ["🍺","🍎","cerveja"],
  ["🍻","🍎","cerveja brinde"],
  ["🥂","🍎","champanhe taça"],
  ["🍷","🍎","vinho"],
  ["🍸","🍎","coquetel"],
  ["🍹","🍎","drink tropical"],
  ["🧊","🍎","gelo"],
  ["🍾","🍎","champanhe garrafa"],
  ["🥃","🍎","uísque"],
  ["🫗","🍎","derramando"],
  // ── Viagens ──
  ["🚗","🚗","carro"],
  ["🚕","🚗","táxi"],
  ["🚙","🚗","SUV carro"],
  ["🚌","🚗","ônibus"],
  ["🚎","🚗","van"],
  ["🏎️","🚗","carro corrida"],
  ["🚓","🚗","polícia viatura"],
  ["🚑","🚗","ambulância"],
  ["🚒","🚗","bombeiros"],
  ["🚐","🚗","van minibus"],
  ["🛻","🚗","caminhonete"],
  ["🚚","🚗","caminhão"],
  ["🚛","🚗","carreta"],
  ["🚜","🚗","trator"],
  ["🏍️","🚗","moto"],
  ["🛵","🚗","scooter"],
  ["🚲","🚗","bicicleta"],
  ["🛴","🚗","patinete"],
  ["🛺","🚗","tuk-tuk"],
  ["✈️","🚗","avião voo"],
  ["🛩️","🚗","avião pequeno"],
  ["🚀","🚗","foguete espaço"],
  ["🛸","🚗","disco voador ovni"],
  ["🚁","🚗","helicóptero"],
  ["🛶","🚗","barco canoa"],
  ["⛵","🚗","veleiro barco"],
  ["🚤","🚗","lancha barco"],
  ["🛥️","🚗","barco motor"],
  ["🛳️","🚗","navio cruzeiro"],
  ["⛴️","🚗","balsa"],
  ["🚢","🚗","navio"],
  ["⚓","🚗","âncora"],
  ["⛽","🚗","gasolina posto"],
  ["🚧","🚗","construção obra"],
  ["🏗️","🚗","construção guindaste"],
  ["🌉","🚗","ponte noite"],
  ["🗼","🚗","torre Eiffel Paris"],
  ["🗽","🚗","estátua liberdade"],
  ["🗿","🚗","estátua pedra"],
  ["🏰","🚗","castelo"],
  ["🏯","🚗","castelo japonês"],
  ["🏟️","🚗","estádio"],
  ["🎡","🚗","roda gigante"],
  ["🎢","🚗","montanha russa"],
  ["🎠","🚗","carrossel"],
  ["⛲","🚗","fonte"],
  ["🏖️","🚗","praia"],
  ["🏝️","🚗","ilha"],
  ["🏜️","🚗","deserto"],
  ["🏕️","🚗","acampamento"],
  ["⛺","🚗","barraca"],
  ["🌋","🚗","vulcão"],
  ["🏔️","🚗","montanha neve"],
  ["⛰️","🚗","montanha"],
  ["🗻","🚗","monte fuji"],
  ["🏠","🚗","casa"],
  ["🏡","🚗","casa jardim"],
  ["🏢","🚗","prédio escritório"],
  ["🏣","🚗","correios"],
  ["🏤","🚗","correios europeu"],
  ["🏥","🚗","hospital"],
  ["🏦","🚗","banco"],
  ["🏧","🚗","caixa eletrônico"],
  ["🏨","🚗","hotel"],
  ["🏩","🚗","hotel amor"],
  ["🏪","🚗","loja"],
  ["🏫","🚗","escola"],
  ["🏬","🚗","shopping"],
  ["🏭","🚗","fábrica"],
  ["🌃","🚗","noite cidade"],
  ["🌆","🚗","cidade entardecer"],
  ["🌇","🚗","cidade pôr do sol"],
  ["🌉","🚗","ponte"],
  ["🌌","🚗","galáxia espaço"],
  ["🌠","🚗","estrela cadente"],
  ["🎆","🚗","fogos"],
  ["🎇","🚗","sparkler"],
  ["🗺️","🚗","mapa"],
  ["🧭","🚗","bússola"],
  ["🌍","🚗","terra europa africa"],
  ["🌎","🚗","terra américas"],
  ["🌏","🚗","terra asia"],
  ["🗾","🚗","japão"],
  ["🏁","🚗","bandeira xadrez"],
  ["🚩","🚗","bandeira vermelha"],
  ["🎌","🚗","bandeiras cruzadas"],
  ["🏴","🚗","bandeira preta"],
  ["🏳️","🚗","bandeira branca"],
  // ── Atividades ──
  ["⚽","⚽","futebol bola"],
  ["🏀","⚽","basquete"],
  ["🏈","⚽","futebol americano"],
  ["⚾","⚽","beisebol"],
  ["🥎","⚽","softball"],
  ["🎾","⚽","tênis"],
  ["🏐","⚽","vôlei"],
  ["🏉","⚽","rúgbi"],
  ["🥏","⚽","frisbee"],
  ["🎱","⚽","sinuca bilhar"],
  ["🏓","⚽","ping pong tênis mesa"],
  ["🏸","⚽","badminton"],
  ["🥊","⚽","boxe luva"],
  ["🥋","⚽","artes marciais"],
  ["🥅","⚽","gol rede"],
  ["⛳","⚽","golfe"],
  ["🏹","⚽","arco flecha"],
  ["🎣","⚽","pesca"],
  ["🤿","⚽","mergulho"],
  ["🎿","⚽","esqui"],
  ["🛷","⚽","trenó"],
  ["🥌","⚽","curling"],
  ["🪃","⚽","bumerangue"],
  ["🏋️","⚽","musculação academia"],
  ["🤸","⚽","ginástica"],
  ["🤼","⚽","luta"],
  ["🤺","⚽","esgrima"],
  ["🏇","⚽","hipismo corrida cavalo"],
  ["⛷️","⚽","esqui"],
  ["🏂","⚽","snowboard"],
  ["🪂","⚽","paraquedas"],
  ["🏊","⚽","natação nadar"],
  ["🚵","⚽","mountain bike"],
  ["🚴","⚽","ciclismo bicicleta"],
  ["🏆","⚽","troféu campeão"],
  ["🥇","⚽","medalha ouro"],
  ["🥈","⚽","medalha prata"],
  ["🥉","⚽","medalha bronze"],
  ["🏅","⚽","medalha"],
  ["🎖️","⚽","medalha honra"],
  ["🏵️","⚽","roseta"],
  ["🎗️","⚽","laço fita"],
  ["🎫","⚽","ingresso"],
  ["🎟️","⚽","ingresso evento"],
  ["🎪","⚽","circo"],
  ["🤹","⚽","malabarismo"],
  ["🎭","⚽","teatro"],
  ["🎨","⚽","arte pintura"],
  ["🎬","⚽","cinema claquete"],
  ["🎤","⚽","microfone cantar"],
  ["🎧","⚽","fone ouvido música"],
  ["🎼","⚽","partitura música"],
  ["🎵","⚽","nota musical"],
  ["🎶","⚽","notas musicais"],
  ["🎹","⚽","piano teclado"],
  ["🥁","⚽","bateria"],
  ["🪘","⚽","tambor"],
  ["🎷","⚽","saxofone"],
  ["🎺","⚽","trompete"],
  ["🎸","⚽","guitarra violão"],
  ["🪕","⚽","banjo"],
  ["🎻","⚽","violino"],
  ["🪗","⚽","acordeão"],
  ["🎲","⚽","dado jogo"],
  ["🎯","⚽","alvo dardo"],
  ["🎰","⚽","caça-níquel"],
  ["🎳","⚽","boliche"],
  ["🪀","⚽","ioiô"],
  ["🪁","⚽","estilingue"],
  ["🎮","⚽","videogame controle"],
  ["🕹️","⚽","joystick"],
  ["🧩","⚽","quebra-cabeça puzzle"],
  ["🪆","⚽","matrioska boneca"],
  ["♟️","⚽","xadrez"],
  ["🃏","⚽","carta baralho"],
  ["🀄","⚽","mahjong"],
  ["🎴","⚽","cartas"],
  ["🎭","⚽","fantasia"],
  ["🎪","⚽","parque diversões"],
  ["🎠","⚽","carrossel"],
  ["🎡","⚽","roda gigante"],
  ["🎢","⚽","montanha russa"],
  ["🤡","⚽","palhaço"],
  ["🎉","⚽","festa confete"],
  ["🎊","⚽","celebração"],
  ["🎈","⚽","balão"],
  ["🎀","⚽","laço presente"],
  ["🎁","⚽","presente"],
  // ── Objetos ──
  ["💡","💡","lâmpada ideia"],
  ["🔦","💡","lanterna"],
  ["🕯️","💡","vela"],
  ["🪔","💡","lamparina"],
  ["🧯","💡","extintor"],
  ["🛢️","💡","barril petróleo"],
  ["💰","💡","dinheiro saco"],
  ["💵","💡","dinheiro nota"],
  ["💴","💡","yen"],
  ["💶","💡","euro"],
  ["💷","💡","libra"],
  ["💸","💡","dinheiro voando"],
  ["💳","💡","cartão crédito"],
  ["🏧","💡","caixa eletrônico"],
  ["💹","💡","gráfico alta"],
  ["📈","💡","gráfico subindo"],
  ["📉","💡","gráfico caindo"],
  ["📊","💡","gráfico barras"],
  ["📋","💡","prancheta"],
  ["📌","💡","alfinete"],
  ["📍","💡","pino mapa"],
  ["📎","💡","clipe"],
  ["🖇️","💡","clipes"],
  ["📏","💡","régua"],
  ["📐","💡","esquadro"],
  ["✂️","💡","tesoura"],
  ["🗃️","💡","arquivo"],
  ["🗂️","💡","pasta"],
  ["🗄️","💡","armário"],
  ["🗑️","💡","lixeira"],
  ["🔒","💡","cadeado fechado"],
  ["🔓","💡","cadeado aberto"],
  ["🔏","💡","cadeado caneta"],
  ["🔐","💡","cadeado chave"],
  ["🔑","💡","chave"],
  ["🗝️","💡","chave antiga"],
  ["🔨","💡","martelo"],
  ["🪓","💡","machado"],
  ["⛏️","💡","picareta"],
  ["⚒️","💡","ferramentas"],
  ["🛠️","💡","ferramentas"],
  ["🗡️","💡","adaga"],
  ["⚔️","💡","espadas cruzadas"],
  ["🛡️","💡","escudo"],
  ["🔧","💡","chave inglesa"],
  ["🪛","💡","chave fenda"],
  ["🔩","💡","parafuso"],
  ["⚙️","💡","engrenagem"],
  ["🗜️","💡","grampo"],
  ["⚖️","💡","balança justiça"],
  ["🦯","💡","bengala"],
  ["🔗","💡","corrente link"],
  ["⛓️","💡","correntes"],
  ["🪝","💡","gancho"],
  ["🧲","💡","ímã"],
  ["🪜","💡","escada"],
  ["🧪","💡","tubo laboratório"],
  ["🧫","💡","placa petri"],
  ["🔬","💡","microscópio"],
  ["🔭","💡","telescópio"],
  ["📡","💡","antena satélite"],
  ["💉","💡","seringa injeção"],
  ["🩸","💡","sangue"],
  ["💊","💡","pílula remédio"],
  ["🩹","💡","curativo"],
  ["🩺","💡","estetoscópio"],
  ["🚪","💡","porta"],
  ["🪟","💡","janela"],
  ["🪑","💡","cadeira"],
  ["🚽","💡","vaso sanitário"],
  ["🪠","💡","desentupidor"],
  ["🚿","💡","chuveiro"],
  ["🛁","💡","banheira"],
  ["🪞","💡","espelho"],
  ["🪒","💡","barbeador"],
  ["🧴","💡","loção"],
  ["🧹","💡","vassoura"],
  ["🧺","💡","cesta"],
  ["🧻","💡","papel higiênico"],
  ["🪣","💡","balde"],
  ["🧼","💡","sabão"],
  ["🪥","💡","escova dente"],
  ["🛒","💡","carrinho compras"],
  ["🚬","💡","cigarro"],
  ["⚰️","💡","caixão"],
  ["🧲","💡","ímã"],
  ["📱","💡","celular smartphone"],
  ["📲","💡","celular seta"],
  ["💻","💡","laptop notebook"],
  ["🖥️","💡","monitor desktop"],
  ["🖨️","💡","impressora"],
  ["⌨️","💡","teclado"],
  ["🖱️","💡","mouse"],
  ["🖲️","💡","trackball"],
  ["💾","💡","disquete"],
  ["💿","💡","cd"],
  ["📀","💡","dvd"],
  ["🧮","💡","calculadora"],
  ["📷","💡","câmera foto"],
  ["📸","💡","câmera flash"],
  ["📹","💡","câmera vídeo"],
  ["🎥","💡","câmera filme"],
  ["📽️","💡","projetor"],
  ["🎞️","💡","filme rolo"],
  ["📞","💡","telefone"],
  ["☎️","💡","telefone fixo"],
  ["📟","💡","pager"],
  ["📠","💡","fax"],
  ["📺","💡","televisão"],
  ["📻","💡","rádio"],
  ["🎙️","💡","microfone estúdio"],
  ["🎚️","💡","equalizador"],
  ["🎛️","💡","controles"],
  ["🧭","💡","bússola"],
  ["⏱️","💡","cronômetro"],
  ["⏲️","💡","timer"],
  ["⏰","💡","despertador"],
  ["🕰️","💡","relógio antigo"],
  ["⌚","💡","relógio pulso"],
  ["📝","💡","memo nota"],
  ["✏️","💡","lápis"],
  ["🖊️","💡","caneta"],
  ["🖋️","💡","caneta tinta"],
  ["📖","💡","livro aberto"],
  ["📚","💡","livros"],
  ["📓","💡","caderno"],
  ["📒","💡","caderno amarelo"],
  ["📃","💡","página"],
  ["📄","💡","documento"],
  ["📑","💡","marcador"],
  ["🗒️","💡","bloco"],
  ["🗓️","💡","calendário"],
  ["📅","💡","calendário"],
  ["📆","💡","calendário"],
  ["📇","💡","cartão index"],
  ["📈","💡","gráfico subindo"],
  ["🗞️","💡","jornal"],
  ["📰","💡","jornal"],
  ["📓","💡","caderno"],
  ["🔖","💡","marcador livro"],
  ["🏷️","💡","etiqueta"],
  ["💰","💡","dinheiro"],
  ["📦","💡","caixa pacote"],
  ["📫","💡","caixa correio"],
  ["📮","💡","caixa postal"],
  ["📬","💡","correio carta"],
  ["📭","💡","correio vazio"],
  ["📜","💡","pergaminho"],
  ["📊","💡","planilha"],
  ["🗺️","💡","mapa"],
  // ── Símbolos ──
  ["❤️","❤️","coração amor vermelho"],
  ["🧡","❤️","coração laranja"],
  ["💛","❤️","coração amarelo"],
  ["💚","❤️","coração verde"],
  ["💙","❤️","coração azul"],
  ["💜","❤️","coração roxo"],
  ["🖤","❤️","coração preto"],
  ["🤍","❤️","coração branco"],
  ["🤎","❤️","coração marrom"],
  ["💔","❤️","coração partido"],
  ["❣️","❤️","exclamação coração"],
  ["💕","❤️","dois corações"],
  ["💞","❤️","corações girando"],
  ["💓","❤️","coração batendo"],
  ["💗","❤️","coração crescendo"],
  ["💖","❤️","coração brilhante"],
  ["💘","❤️","coração flecha"],
  ["💝","❤️","coração laço"],
  ["💟","❤️","decoração coração"],
  ["❤️‍🔥","❤️","coração fogo paixão"],
  ["❤️‍🩹","❤️","coração curativo"],
  ["🫀","❤️","coração órgão"],
  ["✅","❤️","check aprovado"],
  ["❌","❤️","erro errado"],
  ["⭕","❤️","círculo vazio"],
  ["🚫","❤️","proibido"],
  ["💯","❤️","cem por cento"],
  ["⚠️","❤️","aviso alerta"],
  ["🔔","❤️","sino notificação"],
  ["🔕","❤️","sino mudo"],
  ["💬","❤️","balão fala"],
  ["💭","❤️","balão pensamento"],
  ["🗯️","❤️","raiva balão"],
  ["📢","❤️","megafone alto-falante"],
  ["📣","❤️","megafone"],
  ["🔊","❤️","volume alto"],
  ["🔉","❤️","volume médio"],
  ["🔈","❤️","volume baixo"],
  ["🔇","❤️","mudo"],
  ["📳","❤️","modo vibrar"],
  ["📴","❤️","celular desligado"],
  ["📵","❤️","sem celular"],
  ["🚷","❤️","sem pessoas"],
  ["🚯","❤️","sem lixo"],
  ["🚳","❤️","sem bicicleta"],
  ["🚱","❤️","sem água"],
  ["🔞","❤️","adulto proibido"],
  ["🔃","❤️","setas circulando"],
  ["🔄","❤️","refresh"],
  ["🔀","❤️","embaralhar"],
  ["🔁","❤️","repetir"],
  ["🔂","❤️","repetir um"],
  ["▶️","❤️","play"],
  ["⏩","❤️","avançar rápido"],
  ["⏭️","❤️","pular"],
  ["⏯️","❤️","play pause"],
  ["◀️","❤️","voltar"],
  ["⏪","❤️","retroceder"],
  ["⏮️","❤️","início"],
  ["🔼","❤️","seta cima"],
  ["⏫","❤️","seta dupla cima"],
  ["🔽","❤️","seta baixo"],
  ["⏬","❤️","seta dupla baixo"],
  ["⏸️","❤️","pause"],
  ["⏹️","❤️","stop"],
  ["⏺️","❤️","gravar"],
  ["🎦","❤️","cinema"],
  ["🔅","❤️","brilho baixo"],
  ["🔆","❤️","brilho alto"],
  ["📶","❤️","sinal wifi"],
  ["📳","❤️","vibrar"],
  ["🔱","❤️","tridente"],
  ["📛","❤️","crachá"],
  ["🔰","❤️","símbolo novato"],
  ["♻️","❤️","reciclagem"],
  ["✅","❤️","aprovado"],
  ["🆗","❤️","ok"],
  ["🆒","❤️","cool"],
  ["🆕","❤️","novo"],
  ["🆓","❤️","grátis"],
  ["🆙","❤️","up"],
  ["🆘","❤️","sos emergência"],
  ["🅰️","❤️","tipo a"],
  ["🅱️","❤️","tipo b"],
  ["🅾️","❤️","tipo o"],
  ["🆎","❤️","tipo ab"],
  ["🆑","❤️","cl"],
  ["🔤","❤️","abc letras"],
  ["🔡","❤️","minúsculas"],
  ["🔠","❤️","maiúsculas"],
  ["🔣","❤️","símbolos"],
  ["ℹ️","❤️","informação"],
  ["🔍","❤️","lupa busca"],
  ["🔎","❤️","lupa direita"],
  ["💤","❤️","dormindo zzz"],
  ["♨️","❤️","vapor quente"],
  ["🚀","❤️","foguete"],
  ["💥","❤️","explosão bang"],
  ["💢","❤️","raiva"],
  ["💨","❤️","vento rajada"],
  ["💦","❤️","água respingo"],
  ["💧","❤️","gota água"],
  ["🔥","❤️","fogo chamas"],
  ["✨","❤️","brilho estrelas"],
  ["🌟","❤️","estrela brilhante"],
  ["⭐","❤️","estrela"],
  ["💫","❤️","estrela girando"],
  ["🌙","❤️","lua"],
  ["☀️","❤️","sol"],
  ["🌤️","❤️","sol parcial"],
  ["⛅","❤️","nublado"],
  ["🌈","❤️","arco-íris"],
  ["🎯","❤️","alvo"],
  ["🎁","❤️","presente"],
  ["🎉","❤️","festa"],
  ["🎊","❤️","comemorando"],
  ["🎈","❤️","balão"],
  ["🎀","❤️","laço"],
  ["🎗️","❤️","fita"],
  ["🏆","❤️","troféu"],
  ["🥇","❤️","primeiro ouro"],
  ["⚡","❤️","raio elétrico"],
  ["🌊","❤️","onda"],
  ["☄️","❤️","cometa"],
  ["🌀","❤️","ciclone"],
  ["🌪️","❤️","tornado"],
  ["🌫️","❤️","névoa"],
  ["❄️","❤️","neve gelo"],
  ["🔮","❤️","bola cristal"],
  ["🧿","❤️","olho grego"],
  ["🪬","❤️","amuleto"],
  ["☮️","❤️","paz"],
  ["✝️","❤️","cruz"],
  ["☪️","❤️","islâmico"],
  ["🕉️","❤️","om hinduísmo"],
  ["✡️","❤️","estrela davi"],
  ["☯️","❤️","yin yang"],
  ["♾️","❤️","infinito"],
  ["💲","❤️","cifrão dinheiro"],
  ["©️","❤️","copyright"],
  ["®️","❤️","registrado"],
  ["™️","❤️","marca"],
  ["#️⃣","❤️","hashtag"],
  ["*️⃣","❤️","asterisco"],
  ["0️⃣","❤️","zero"],
  ["1️⃣","❤️","um"],
  ["2️⃣","❤️","dois"],
  ["3️⃣","❤️","três"],
  ["4️⃣","❤️","quatro"],
  ["5️⃣","❤️","cinco"],
  ["6️⃣","❤️","seis"],
  ["7️⃣","❤️","sete"],
  ["8️⃣","❤️","oito"],
  ["9️⃣","❤️","nove"],
  ["🔟","❤️","dez"],
  // ── Bandeiras ──
  ["🏁","🏁","bandeira xadrez"],
  ["🚩","🏁","bandeira vermelha alerta"],
  ["🎌","🏁","bandeiras japão"],
  ["🏴","🏁","bandeira preta"],
  ["🏳️","🏁","bandeira branca paz"],
  ["🏳️‍🌈","🏁","lgbtq arco-íris"],
  ["🇧🇷","🏁","brasil brasileiro"],
  ["🇺🇸","🏁","estados unidos eua"],
  ["🇬🇧","🏁","reino unido uk"],
  ["🇪🇸","🏁","espanha espanhol"],
  ["🇵🇹","🏁","portugal português"],
  ["🇩🇪","🏁","alemanha"],
  ["🇫🇷","🏁","france França"],
  ["🇮🇹","🏁","itália"],
  ["🇯🇵","🏁","japão"],
  ["🇰🇷","🏁","coreia"],
  ["🇨🇳","🏁","china"],
  ["🇷🇺","🏁","rússia"],
  ["🇮🇳","🏁","índia"],
  ["🇦🇷","🏁","argentina"],
  ["🇨🇦","🏁","canadá"],
  ["🇲🇽","🏁","méxico"],
  ["🇨🇴","🏁","colômbia"],
  ["🇻🇪","🏁","venezuela"],
  ["🇨🇱","🏁","chile"],
  ["🇵🇾","🏁","paraguai"],
  ["🇺🇾","🏁","uruguai"],
  ["🇧🇴","🏁","bolívia"],
  ["🇵🇪","🏁","peru"],
  ["🇪🇨","🏁","equador"],
  ["🇦🇺","🏁","austrália"],
  ["🇿🇦","🏁","africa do sul"],
  ["🇵🇦","🏁","panamá"],
  ["🇨🇺","🏁","cuba"],
  ["🇳🇬","🏁","nigeria"],
  ["🇮🇱","🏁","israel"],
  ["🇸🇦","🏁","arabia saudita"],
  ["🇹🇷","🏁","turquia"],
  ["🇳🇱","🏁","holanda países baixos"],
  ["🇸🇪","🏁","suécia"],
  ["🇳🇴","🏁","noruega"],
  ["🇫🇮","🏁","finlândia"],
  ["🇩🇰","🏁","dinamarca"],
  ["🇵🇱","🏁","polônia"],
  ["🇺🇦","🏁","ucrânia"],
  ["🇬🇷","🏁","grécia"],
  ["🇨🇭","🏁","suíça"],
  ["🇦🇹","🏁","áustria"],
  ["🇧🇪","🏁","bélgica"],
  ["🇮🇪","🏁","irlanda"],
  ["🇸🇬","🏁","singapura"],
]

// Total de emojis: 965

const EMOJI_CATS = [...new Set(EMOJI_DATA.map(e => e[1]))]
const CAT_NAMES  = {
  '😀':'Rostos','👋':'Pessoas','🐶':'Animais','🍎':'Comida',
  '🚗':'Viagens','⚽':'Atividades','💡':'Objetos','❤️':'Símbolos','🏁':'Bandeiras',
}

// ── Emoji Picker ──────────────────────────────────────────────────────────────

function EmojiPicker({ anchorRef, onSelect, onClose }) {
  const [search, setSearch]   = useState('')
  const [cat, setCat]         = useState(EMOJI_CATS[0])
  const [pos, setPos]         = useState({ top: 0, left: 0 })
  const pickerRef = useRef()
  const inputRef  = useRef()

  useEffect(() => {
    // Posiciona o picker relativo ao botão âncora usando coordenadas da viewport
    if (anchorRef?.current) {
      const r = anchorRef.current.getBoundingClientRect()
      setPos({ top: r.bottom + 4, left: r.left })
    }
    inputRef.current?.focus()
    function handler(e) {
      if (pickerRef.current && !pickerRef.current.contains(e.target) &&
          anchorRef?.current && !anchorRef.current.contains(e.target)) onClose()
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [onClose, anchorRef])

  const q = search.toLowerCase().trim()
  const filtered = q
    ? EMOJI_DATA.filter(([e, c, k]) => k.includes(q) || e.includes(q))
    : EMOJI_DATA.filter(([e, c]) => c === cat)

  const shown = filtered.slice(0, 200)

  return createPortal(
    <div ref={pickerRef} style={{
      position: 'fixed', top: pos.top, left: pos.left, zIndex: 99999,
      background: 'var(--bg2)', border: '1px solid var(--border)',
      borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
      width: 320,
    }}>
      {/* Busca */}
      <div style={{ padding: '8px 8px 0' }}>
        <input ref={inputRef}
          placeholder="Buscar emoji..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => e.stopPropagation()}
          style={{
            width: '100%', padding: '6px 10px', borderRadius: 8,
            border: '1px solid var(--border)', background: 'var(--bg3)',
            color: 'var(--text)', fontSize: 13, outline: 'none',
            boxSizing: 'border-box',
          }}
        />
      </div>

      {/* Categorias (só quando não está buscando) */}
      {!q && (
        <div style={{ display: 'flex', padding: '6px 6px 0', borderBottom: '1px solid var(--border)', overflowX: 'auto' }}>
          {EMOJI_CATS.map(c => (
            <button key={c} type="button" title={CAT_NAMES[c]}
              onMouseDown={e => { e.preventDefault(); setCat(c) }}
              style={{
                flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer',
                fontSize: 17, padding: '5px 6px', borderRadius: '6px 6px 0 0',
                borderBottom: cat === c ? '2px solid var(--accent)' : '2px solid transparent',
                opacity: cat === c ? 1 : 0.45, transition: 'all 0.1s',
              }}>{c}</button>
          ))}
        </div>
      )}

      {/* Label resultado busca */}
      {q && (
        <div style={{ padding: '6px 10px 2px', fontSize: 11, color: 'var(--muted)' }}>
          {filtered.length === 0 ? 'Nenhum resultado' : `${Math.min(filtered.length, 200)} resultado${filtered.length !== 1 ? 's' : ''}${filtered.length > 200 ? ' (mostrando 200)' : ''}`}
        </div>
      )}

      {/* Grid */}
      <div style={{ padding: '4px 4px 6px', display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: 1, maxHeight: 220, overflowY: 'auto' }}>
        {shown.map(([emoji], i) => (
          <button key={i} type="button"
            onMouseDown={e => { e.preventDefault(); onSelect(emoji) }}
            title={emoji}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              fontSize: 19, padding: '4px 2px', borderRadius: 6,
              lineHeight: 1, transition: 'background 0.08s', textAlign: 'center',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--bg3)'}
            onMouseLeave={e => e.currentTarget.style.background = 'none'}
          >{emoji}</button>
        ))}
      </div>
    </div>,
    document.body
  )
}

// ── MsgEditor ─────────────────────────────────────────────────────────────────

export function MsgEditor({ value, onChange, placeholder, minHeight = 120 }) {
  const ref               = useRef()
  const [showEmoji, setShowEmoji] = useState(false)
  const emojiBtnRef = useRef()

  const htmlWarning = useMemo(() => {
    if (!value) return null
    const r = validateTelegramHtml(value)
    return r.ok ? null : r.error
  }, [value])

  function wrap(open, close) {
    const el = ref.current; if (!el) return
    const s = el.selectionStart, e = el.selectionEnd, sel = el.value.slice(s, e)
    onChange(el.value.slice(0, s) + open + sel + close + el.value.slice(e))
    setTimeout(() => { el.focus(); el.selectionStart = s + open.length; el.selectionEnd = s + open.length + sel.length }, 0)
  }

  function insertEmoji(emoji) {
    const el = ref.current
    if (!el) { onChange((value || '') + emoji); return }
    const s = el.selectionStart ?? (value || '').length
    const v = value || ''
    onChange(v.slice(0, s) + emoji + v.slice(s))
    setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = s + emoji.length }, 0)
    setShowEmoji(false)
  }

  const btns = [
    { l: 'B',  title: 'Negrito',    o: '<b>',    c: '</b>',    s: { fontWeight: 700 } },
    { l: 'I',  title: 'Itálico',    o: '<i>',    c: '</i>',    s: { fontStyle: 'italic' } },
    { l: 'U',  title: 'Sublinhado', o: '<u>',    c: '</u>',    s: { textDecoration: 'underline' } },
    { l: 'S',  title: 'Tachado',    o: '<s>',    c: '</s>',    s: { textDecoration: 'line-through' } },
    { l: '<>', title: 'Código',     o: '<code>', c: '</code>', s: { fontFamily: 'var(--mono)', fontSize: 11 } },
  ]

  return (
    <>
      <div style={{ borderRadius: htmlWarning ? '10px 10px 0 0' : 10, overflow: 'hidden', border: '1px solid var(--border)', borderBottom: htmlWarning ? 'none' : undefined }}>
        <div style={{ display: 'flex', gap: 2, padding: '6px 8px', background: 'var(--bg3)', borderBottom: '1px solid var(--border)', position: 'relative' }}>
          {btns.map(b => (
            <button key={b.l} type="button" title={b.title}
              onMouseDown={e => { e.preventDefault(); wrap(b.o, b.c) }}
              style={{ ...b.s, background: 'transparent', border: 'none', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', color: 'var(--muted)', fontSize: 12, transition: 'all 0.1s' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg2)'; e.currentTarget.style.color = 'var(--text)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--muted)' }}
            >{b.l}</button>
          ))}

          <div style={{ width: 1, background: 'var(--border)', margin: '2px 4px' }} />

          <button ref={emojiBtnRef} type="button" title="Emojis"
            onMouseDown={e => { e.preventDefault(); setShowEmoji(v => !v) }}
            style={{ background: showEmoji ? 'var(--bg2)' : 'transparent', border: 'none', borderRadius: 6, padding: '2px 7px', cursor: 'pointer', fontSize: 15, lineHeight: 1, transition: 'all 0.1s' }}>
            😊
          </button>

          {showEmoji && <EmojiPicker anchorRef={emojiBtnRef} onSelect={insertEmoji} onClose={() => setShowEmoji(false)} />}
        </div>
        <textarea ref={ref} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
          style={{ width: '100%', minHeight, padding: '10px 12px', background: 'var(--bg2)', border: 'none', color: 'var(--text)', fontSize: 13, lineHeight: 1.6, outline: 'none', fontFamily: 'var(--font)', resize: 'vertical', boxSizing: 'border-box', display: 'block' }}
        />
      </div>
      {htmlWarning && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '7px 10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '0 0 10px 10px', fontSize: 12, color: '#ef4444', lineHeight: 1.5, marginBottom: 4 }}>
          <span style={{ marginTop: 1, flexShrink: 0 }}>⚠</span>
          <span>{htmlWarning}</span>
        </div>
      )}
    </>
  )
}

// ── MessagePreviewModal ───────────────────────────────────────────────────────

export function MessagePreviewModal({ item, onClose }) {
  if (!item) return null
  const message  = item.message_override || item.message || item.caption || ''
  const fileType = item.type || item.file_type || 'text'
  const fileUrl  = item.file_url || ''
  const buttons  = (() => {
    try { return Array.isArray(item.buttons) ? item.buttons : JSON.parse(item.buttons || '[]') }
    catch { return [] }
  })()
  const validBtns = buttons.filter(b => b && b.text)
  const isUrl = fileUrl && (fileUrl.startsWith('http://') || fileUrl.startsWith('https://'))
  const mediaIconMap = {
    photo:      <Image    size={36} color="var(--muted)" />,
    video:      <Video    size={36} color="var(--muted)" />,
    video_note: <Video    size={36} color="var(--muted)" />,
    audio:      <Mic      size={36} color="var(--muted)" />,
    voice:      <Mic      size={36} color="var(--muted)" />,
    document:   <FileText size={36} color="var(--muted)" />,
  }
  function MediaBlock() {
    if (fileType === 'text' || !fileType) return null
    return (
      <div style={{ borderRadius: 10, overflow: 'hidden', marginBottom: message ? 8 : 0, background: 'var(--bg3)', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 110 }}>
        {isUrl && fileType === 'photo' && <img src={fileUrl} alt="" style={{ maxWidth: '100%', maxHeight: 220, display: 'block', borderRadius: 10 }} />}
        {isUrl && (fileType === 'video' || fileType === 'video_note') && <video src={fileUrl} muted style={{ maxWidth: '100%', maxHeight: 220, borderRadius: 10, display: 'block' }} />}
        {isUrl && (fileType === 'audio' || fileType === 'voice') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', width: '100%' }}>
            <Mic size={20} color="var(--accent)" />
            <div style={{ flex: 1, height: 4, background: 'var(--border)', borderRadius: 4 }}><div style={{ width: '40%', height: '100%', background: 'var(--accent)', borderRadius: 4 }} /></div>
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>0:00</span>
          </div>
        )}
        {isUrl && fileType === 'document' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', width: '100%' }}>
            <FileText size={22} color="var(--accent)" />
            <span style={{ fontSize: 12, color: 'var(--text)', wordBreak: 'break-all' }}>{fileUrl.split('/').pop()}</span>
          </div>
        )}
        {!isUrl && fileUrl && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 20 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)', wordBreak: 'break-all', textAlign: 'center', maxWidth: 220 }}>{fileUrl.slice(0, 40)}…</span>
            <span style={{ fontSize: 10, color: 'var(--muted2)' }}>file_id capturado</span>
          </div>
        )}
        {!fileUrl && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 20, opacity: 0.45 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Sem arquivo</span>
          </div>
        )}
      </div>
    )
  }
  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 420, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Eye size={16} color="var(--accent)" />
            <span className="modal-title">Prévia da mensagem</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
            {item.label && <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--text)' }}>{item.label}</span>}
            <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>{fileType}</span>
            {item.bot_username && <span style={{ fontSize: 11, padding: '2px 8px', background: 'rgba(59,130,246,0.08)', borderRadius: 6, color: 'var(--accent)', fontFamily: 'var(--mono)' }}>@{item.bot_username}</span>}
            {item.leads_count > 0 && <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>{item.leads_count?.toLocaleString('pt-BR')} leads</span>}
          </div>
          <div style={{ background: 'var(--bg3)', borderRadius: 14, padding: '12px 14px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
            <div style={{ maxWidth: '92%' }}>
              <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: '4px 14px 14px 14px', padding: (message && fileType === 'text') ? '10px 14px' : '6px', boxShadow: '0 1px 4px rgba(0,0,0,0.15)', minWidth: 80 }}>
                <MediaBlock />
                {message
                  ? <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.6, wordBreak: 'break-word', padding: fileType !== 'text' ? '4px 6px 2px' : 0 }} dangerouslySetInnerHTML={{ __html: renderTelegramHtml(message) }} />
                  : !fileUrl && <span style={{ fontSize: 12, color: 'var(--muted2)', fontStyle: 'italic' }}>Sem texto</span>}
                <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted2)', marginTop: 4, paddingRight: 2 }}>
                  {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ✓✓
                </div>
              </div>
              {validBtns.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, width: '100%' }}>
                  {validBtns.map((b, i) => (
                    <div key={i} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '7px 12px', fontSize: 12, color: 'var(--accent)', textAlign: 'center', fontWeight: 500 }}>{b.text}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
          {item.message_override && item.message && item.message_override !== item.message && (
            <div style={{ marginTop: 12, padding: '8px 12px', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Mensagem original</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }} dangerouslySetInnerHTML={{ __html: renderTelegramHtml(item.message) }} />
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── TestSender ────────────────────────────────────────────────────────────────

export function TestSender({ botId, bots, fileType, fileUrl, onFileUrl, selectedFile, onSelectedFile, message, buttons, toast }) {
  const [telegramId, setTelegramId] = useState('')
  const [sending, setSending]       = useState(false)
  const fileRef   = useRef()
  const acceptMap = { photo: 'image/*', video: 'video/*', audio: 'audio/*', voice: 'audio/*', document: '*/*', video_note: 'video/*' }

  useEffect(() => { if (onSelectedFile) onSelectedFile(null) }, [fileType]) // eslint-disable-line react-hooks/exhaustive-deps

  async function sendTest() {
    if (!botId)      { toast('Selecione um bot', 'err'); return }
    if (!telegramId) { toast('Informe seu Telegram ID', 'err'); return }
    if (fileType !== 'text' && !selectedFile && !fileUrl) { toast('Selecione um arquivo ou informe um file_id', 'err'); return }
    setSending(true)
    try {
      const bot = bots.find(b => b.id === botId)
      if (!bot) throw new Error('Bot não encontrado')
      const validBtns    = (buttons || []).filter(b => b.text && b.value)
      const reply_markup = validBtns.length > 0
        ? JSON.stringify({ inline_keyboard: validBtns.map(b => ([{ text: b.text, url: b.type === 'url' ? b.value : `https://t.me/${b.value}` }])) })
        : null
      if (fileType === 'text') {
        const params = new URLSearchParams({ chat_id: telegramId, text: message || 'Teste', parse_mode: 'HTML' })
        if (reply_markup) params.append('reply_markup', reply_markup)
        const res  = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, { method: 'POST', body: params })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro')
        toast('Teste enviado!', 'ok')
      } else {
        const methodMap = { photo: 'sendPhoto', video: 'sendVideo', audio: 'sendAudio', document: 'sendDocument', voice: 'sendVoice', video_note: 'sendVideoNote', animation: 'sendAnimation' }
        const fieldMap  = { photo: 'photo', video: 'video', audio: 'audio', document: 'document', voice: 'voice', video_note: 'video_note', animation: 'animation' }
        const method = methodMap[fileType] || 'sendDocument'
        const field  = fieldMap[fileType]  || 'document'
        const fd = new FormData()
        fd.append('chat_id', telegramId)
        if (selectedFile) fd.append(field, selectedFile); else fd.append(field, fileUrl)
        if (message && fileType !== 'video_note') fd.append('caption', message)
        if (reply_markup) fd.append('reply_markup', reply_markup)
        if (['photo', 'video', 'audio', 'document', 'voice', 'animation'].includes(fileType)) fd.append('parse_mode', 'HTML')
        const res  = await fetch(`https://api.telegram.org/bot${bot.token}/${method}`, { method: 'POST', body: fd })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro')
        const msg = data.result
        const cid = msg.photo ? msg.photo[msg.photo.length - 1].file_id
          : msg.video?.file_id || msg.audio?.file_id || msg.document?.file_id || msg.voice?.file_id || msg.video_note?.file_id || msg.animation?.file_id || null
        if (cid) { onFileUrl(cid); toast('Teste enviado e file_id capturado!', 'ok') }
        else toast('Teste enviado!', 'ok')
      }
    } catch (e) { toast(e.message, 'err') }
    finally { setSending(false) }
  }

  return (
    <div className="card">
      <div className="card-title">Enviar teste</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <label className="label">Telegram ID</label>
          <input className="input" placeholder="123456789" value={telegramId} onChange={e => setTelegramId(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" disabled={sending} onClick={sendTest} style={{ flexShrink: 0 }}>
          <Send size={13} /> {sending ? 'Enviando...' : 'Enviar'}
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>Use @userinfobot para descobrir seu ID</div>
      {fileType !== 'text' && (
        <div style={{ marginTop: 14 }}>
          <div className="divider" style={{ margin: '0 0 14px' }} />
          <input ref={fileRef} type="file" accept={acceptMap[fileType] || '*/*'} style={{ display: 'none' }}
            onChange={e => { if (e.target.files[0] && onSelectedFile) onSelectedFile(e.target.files[0]) }} />
          {selectedFile ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 }}>
              <Upload size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedFile.name}</span>
              <button type="button" onClick={() => onSelectedFile && onSelectedFile(null)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0, lineHeight: 1 }}><X size={13} /></button>
            </div>
          ) : fileUrl ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fileUrl.slice(0, 32)}…</span>
              <span style={{ fontSize: 10, color: 'var(--green)', flexShrink: 0 }}>file_id</span>
            </div>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()} style={{ width: '100%' }}>
            <Upload size={12} /> Selecionar arquivo para teste
          </button>
        </div>
      )}
    </div>
  )
}
