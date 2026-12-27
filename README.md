# 撮影しながら解析

スマートフォンのカメラ、加速度、GPSを記録しながら解析し、深度マップと3D点群を作るWebページ。計算はすべて端末の中で行う。

## GitHub Pagesでの公開

1. このフォルダーの中身をリポジトリの`main`へ入れる
2. Settings → Pages → Build and deploymentで「Deploy from a branch」を選ぶ
3. `main`と`/docs`を選んで保存する

公開先は`https://ユーザー名.github.io/リポジトリ名/`になる。

## 手元での確認

`python3 -m http.server -d docs 8000`を実行し、`http://localhost:8000`を開く。スマートフォンからカメラを使うにはHTTPSが必要である。
