# Pulso

Timer de treino em HTML, CSS e JavaScript, com uma versão Android que roda em WebView.

- Configure treino, descanso e número de séries ou use o cronômetro livre. O círculo azul pisca nos últimos cinco segundos do descanso para avisar que o treino vai recomeçar. Em Preparar treino, escolha o áudio e ligue a câmera se quiser gravar. Marque Gravar este treino e toque em Iniciar treino para iniciar o timer e a gravação juntos após cinco segundos. No celular, a barra inferior leva a Treino, Câmera e Música.
- Ligue a câmera para substituir a foto de fundo pela imagem ao vivo. Use Iniciar gravação, Pausar, Continuar, Recomeçar ou Terminar gravação para controlar a tomada. Use Abrir gravação para ver a última tomada salva. Sobre a imagem da câmera, o vídeo gravado mostra apenas o contador circular. No Android, as gravações vão para a pasta Pulso na galeria.
- Reproduza arquivos de áudio e links compatíveis do YouTube e Spotify no player. Use Baixar só o áudio para guardar o arquivo de um link direto e usá-lo mais tarde, ou Baixar e usar na gravação para também carregá-lo no player. Os botões ficam visíveis e são ativados para links diretos de arquivos de áudio. Links de players como YouTube e Spotify mostram o motivo da indisponibilidade. A câmera começa a gravar quando você toca em Iniciar gravação. O aviso abaixo dos controles de gravação indica se a música selecionada está sendo incluída. Outros links podem ser abertos na plataforma de origem. O vídeo pode incluir áudio de arquivos locais, de links diretos que autorizam a captura e, opcionalmente, do microfone. O áudio de players incorporados não é incluído diretamente.

## Rodar no Windows

Execute `Abrir-Pulso.cmd` com Python 3 instalado, ou sirva a pasta do projeto em localhost com um servidor HTTP local. Abra o endereço indicado no navegador e permita o uso da câmera quando quiser gravar.

## Compilar para Android

O APK requer Android 10 ou superior. Para compilar no Windows, use PowerShell 7, um JDK e o Android SDK com uma plataforma API 34 ou superior e as Build Tools.

Forneça a senha da chave pela variável de ambiente `PULSO_SIGNING_PASSWORD` e execute a partir da raiz do projeto.

```powershell
./android/build.ps1 -SdkRoot 'C:/Android/Sdk' -JavaHome 'C:/Java/JDK' -KeyStore 'C:/assinatura/pulso.p12' -Output './Pulso.apk'
```

Guarde a chave e a senha separadamente do repositório. Para atualizar uma instalação existente, use a mesma chave usada na versão anterior.









