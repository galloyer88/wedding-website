CHÂTEAU PAGE SOURCE: DO NOT UPLOAD THIS FOLDER TO YOUR WEB HOST

The Château page on the website is encrypted with the guest password, so its
details can't be read from the page source. This folder holds the readable
version, so keep it private.

To change the Château page text:
  1. Edit chateau-content.html.
  2. Run (needs Node.js 18 or newer):
       node encrypt.mjs marlo ../wedding-site/index.html
     (Use a different word instead of "marlo" to change the password.)
  3. Upload the updated wedding-site/index.html.

Photos used on the page are in wedding-site/images/:
  chateau-exterior.jpg, room-gloriette.jpg, room-semillon.jpg, alcove-sienne.jpg
(from the Château de Garde room occupancy plan).
