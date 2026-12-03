import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / 'scripts/refresh-gauge-graph-links.py'
spec = importlib.util.spec_from_file_location('gauge_graph_links_builder', path)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class GaugeGraphLinkBuilderTests(unittest.TestCase):
    def test_conflicting_published_products_for_one_station_are_excluded(self):
        index = ''.join(f'<a href="/cgi-bin/wrap_fwo.pl?{product}.html">River heights</a>' for product in builder.PRODUCTS)
        pages = ['https://www.bom.gov.au/fwo/IDQ65398/IDQ65398.036169.plt.shtml',
                 'https://www.bom.gov.au/fwo/IDQ65388/IDQ65388.036169.plt.shtml',
                 'https://www.bom.gov.au/fwo/IDQ65388/IDQ65388.540384.plt.shtml']

        def fetch(url):
            if url == builder.INDEX:
                return index
            if '/cgi-bin/' in url:
                return ''.join(f'<a href="{page}">Plot</a>' for page in pages)
            return f'<img src="{url.replace(".plt.shtml", ".png")}">'

        data = builder.build(fetch, workers=1)
        self.assertEqual(data['ambiguousStationIds'], ['036169'])
        self.assertEqual([row['id'] for row in data['stations']], ['540384'])
        self.assertEqual(len(data['stations'][0]['bulletins']), 12)

    def test_bulletins_are_discovered_from_the_complete_published_index(self):
        text = ''.join(f'<a href="/cgi-bin/wrap_fwo.pl?{product}.html">River heights</a>' for product in builder.PRODUCTS)
        self.assertEqual(len(builder.bulletin_links(text)), 12)
        with self.assertRaises(ValueError):
            builder.bulletin_links(text.replace('IDQ60285', 'OTHER'))

    def test_image_must_be_explicitly_embedded_and_match_the_published_plot(self):
        page = 'https://www.bom.gov.au/fwo/IDQ65398/IDQ65398.036169.plt.shtml'
        graph = 'https://www.bom.gov.au/fwo/IDQ65398/IDQ65398.036169.png'
        self.assertEqual(builder.graph_link('<img src="./IDQ65398.036169.png\n">', page), graph)
        for text in ['<h1>No plot</h1>', '<img src="./IDQ65398.036168.png">', '<img src="https://private.example/IDQ65398.036169.png">']:
            with self.assertRaises(ValueError):
                builder.graph_link(text, page)

    def test_only_public_bom_plot_links_are_followed(self):
        source = 'https://www.bom.gov.au/cgi-bin/wrap_fwo.pl?IDQ60285.html'
        text = '<a href="/fwo/IDQ65398/IDQ65398.036169.plt.shtml">Plot</a><a href="/fwo/IDQ65398/IDQ65398.036169.tbl.shtml">Table</a><a href="https://private.example/IDQ65398.036169.plt.shtml">Other</a>'
        self.assertEqual(builder.plot_links(text, source), {'https://www.bom.gov.au/fwo/IDQ65398/IDQ65398.036169.plt.shtml'})
        for url in ['https://www.bom.gov.au.evil.example/private', 'https://user:secret@www.bom.gov.au/fwo/x', 'javascript:alert(1)']:
            self.assertIsNone(builder.public_url(url, source))


if __name__ == '__main__':
    unittest.main()
