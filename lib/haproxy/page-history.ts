/**
 * Die Prüfsummen der Fehlerdateien, die Tyto in früheren Fassungen ohne eigenes
 * Design geschrieben hat („Standard“), je Sprache und Status.
 *
 * ── Wofür ──
 *
 * Tyto zieht eine Fehlerdatei selbst nach (`isOwnErrorFile` in
 * `error-pages.ts`), wenn sie genau das ist, was Tyto zuletzt geschrieben hat.
 * Das merkt sich die Collection `page_files`, aber erst seit dieser Fassung.
 * Eine Installation von vorher hat dort nichts. Für sie gilt: eine Datei, die
 * Byte für Byte eine frühere Standardseite ist, hat niemand von Hand gebaut,
 * und sie darf ersetzt werden.
 *
 * ── Woher die Zahlen kommen ──
 *
 * Gerechnet mit `errorFiles()` der jeweiligen Fassung, über jeden Commit der
 * Geschichte: das letzte Aussehen ist das jetzige. Fassungen
 * mit eigenem Design („Selbst gestalten“) stehen nicht hier, ihre Dateien
 * kennt nur `page_files`. Die Passwortabfrage fehlt ebenfalls: ihre Seiten
 * schreibt Tyto ohnehin bei jeder Abweichung neu (`ensureLockPages`).
 *
 * ── Wenn sich die Standardseite ändert ──
 *
 * Die neuen Zahlen kommen dazu, die alten bleiben. Der Test in
 * `tests/haproxy/page-files.test.ts` scheitert, solange die jetzige Seite hier
 * fehlt.
 */

/** 0.2.0 bis 0.4.x (nur deutsch) und 0.5.x (deutsch und englisch, die deutsche Fassung ist dieselbe). */
const UNTIL_0_5: Record<string, string> = {
  'de-400': 'b763f35d1aced1aaba9d534b1211bd2b00f2efa9f92366a33a037c9c9cac9f80',
  'de-401': '9369781264a80c04467ba8cf7c28f382c228ca7cfba1cbc184a8fbd6f4b3c4b9',
  'de-403': 'a8aa339c4f115395d871771cb0c3d09c77fdaf25ea95698cd30c70b7d588be2d',
  'de-404': '9c263ffcf2c7bd2f1e120928160a212a62a64c723cf32155c35842c16e1270f3',
  'de-405': '18f3f19b55a8c2b6f807d008bbf7124b9acf154e3572789d134c6db9c2ad42fc',
  'de-408': '13aec7404d52bfed2e3586d1d22ab860cd9a55d4657dc050bf8dbeab7059fb49',
  'de-410': '0d038d529bc0d8d275e2519c8e4c6a29acd33ea1c0ea0f6c8133c8cd0a08f9f2',
  'de-413': 'c1241bbdb30d27100c00f5385f6bee0564f48f0fd7b82ba448faf87e657b0a02',
  'de-429': 'dd73605a8ea9aaa577e67f40b0627ca5958ca7617ecce47ee46f49628c16fa51',
  'de-500': 'd1d82662fa2cee52034972aea2ea6edff57485f91c8d766c849ee39912a71db3',
  'de-501': '22e3d545620fbb0451955f9e62e94a038fc89124fdbdfe1db15334edbacfb407',
  'de-502': '742a0c0292209688ccfd2769cd4c48df91cb76d7be38a66183aee06774331ce5',
  'de-503': '332cfdbdbac9c4e8d80463645ae382a3544cc1318988878ae01fe8e0a0734958',
  'de-504': '011a56773185f44c38532005d2389832750f1ab794d81e2ec87bebba51ea7651',
  'en-400': '558548d95f250fbcce01becfdf45597c844329d4d0381c12c24fea3eba2ba164',
  'en-401': 'b932a0067bde46764e2d0ad594767b24a0a6f49d7da2afcc05a8ef380e6857ca',
  'en-403': 'faa4166c0c575b76a11dc9308e003b6cb311346c05b4c73cb91c5a56204f0e5b',
  'en-404': 'c58f8f51565cd9e5e7100b26ad3ac041205b33af37a4ee5987b9dbcafb34989d',
  'en-405': 'a620b6a845dcea29bfb86b76a8093d68dc134637569d2abcc4115bc3980e5c95',
  'en-408': 'dc815fb5a27e7ede6befc5d715a27280bbb5f32bbc9d0b2907f56841f108074a',
  'en-410': 'cbc21d9cc76ef01aedd27ed0529845b7bb03b0ab7207c5bf5c9f263255bdf6f1',
  'en-413': 'c146572106cff522a931db9bf3ba7d1e02b3050a7b6e88451914d2476c17bfbd',
  'en-429': '829b3f07a7f14cca8f96c4fcbcd7ba3b7b3d123119b1d8f476ce0a0752d73e6c',
  'en-500': '295adffa25c153b17f96ca5e346beeaa708a7a86a2b12b174889e3c45326c3cb',
  'en-501': 'a8fa0e0b5afccb423b423cf10cc331ca8a4324c7fba9970c9f5bafe069e2c0b2',
  'en-502': 'a6df7454aaa0f69d5b90009318f3013dc40e6e8ef5ef09f02d4959fefc1b65d7',
  'en-503': '9d87a81aeedad5d3903ddb4609796470562f1158d9020e77e5d105629fcdb402',
  'en-504': '7eb88c6d3abeda6d8d69f05f6d0169a94da4eef1ff31ded171e454caa8bd9d7e',
};

/** 0.6.0 bis zur Darstellung in den Seiten: die Seite in der Schrift des Systems, hell und dunkel. */
const SINCE_0_6: Record<string, string> = {
  'de-400': '6b671ff1f4846d68d83dc238d4908f203232757130d5c303f8bd562fd6409569',
  'de-401': 'bcaba2cae133aca070a5d97e97e0b7921a39ee0f8ae98a21c24e9d3824577290',
  'de-403': 'f5f228ec9cf17b33254d3d905aefdd86cdf310c01715ff1b007657463eee7ac1',
  'de-404': 'bbc9333629b5dbd0e2fc171208608ccb97b1227e00256e1db003b3acc324fa4f',
  'de-405': '5afac10d53179226859e9d4e8fd0fff25c90046a8944387b8faee72219fdc3d8',
  'de-408': 'd70ca461075e4997beaa5f993dc24403f0eccaa7cd99de3097ac3e1b079d3d11',
  'de-410': '258bba2a58dbeb200eb0d2950db8da77fb75739dc919fe2f378ab3f2c2991954',
  'de-413': '2c04183e09ceb35ebd4911f8a3b2d045941f9bf1341ba87b791d76af72ae7d98',
  'de-429': '76669b3a0a42597abea969b18d56a34d06d04fcee3d46e6dd61c31398130d5ba',
  'de-500': 'e6453d496a5a56f5eb458ed31ad8b8c1c9f5aba9f71cdf4a8d606c81c336bedb',
  'de-501': '25bf84c6bdfb399dc7aa23132833b18e487296d235cd9cc4fbc138a80980c1b1',
  'de-502': 'ec38ffdc252b4a0a8f7ff6627656612d545a08b123400bc58bf3df9ed243307f',
  'de-503': '0acf73df7e2784feb9fd7cca6e99b46d02035ce6facde77af93051898401b03c',
  'de-504': '474944f8940bb1b63b9b4b7f9b3b04c4d787e94e4ec37a219dbc7fb4d9ff3dbb',
  'en-400': 'd6d303fa57b3e2c4fa178dd8fd9fda08b76e28c117bad70e08a83f89f352f0b5',
  'en-401': '3e04ceca51e95d1a8c0ac39fb2f9569a50b632799c62d59adfcf77829f2e3b39',
  'en-403': '529a926938172dcd0f6435a8d72f9e3a85ba1f6887af1158b6195336b8f301df',
  'en-404': '8c646b91b8ddd176d4178eeda59b0421e602ef2c3455ba3ecb416fe83a2d0b2e',
  'en-405': '22de822bcd4e3e5cf413be688fef4f6e890bb7f14741cbd801ba2bba7c896d97',
  'en-408': '5d70d48661816091858b7136e9bd9e03a26c8fa23b28de523486217c9feacf3b',
  'en-410': '6077edcf82bfe7f2de02e0e58485e8ab0ceb2b8623587aa836648a17177755e4',
  'en-413': 'd1bdbcde484b6d8f62dc6a7c5c798be972aa8590c65e5a3c616008dd2133e194',
  'en-429': 'db6ccfe267ef97c1d0844d95e39127ad10d28ff9392a1a0b5a924b5b785809b8',
  'en-500': '03feb35ad923a85bbae84e8c8d57730f1b43b1d631c95c923cf856913c25bf86',
  'en-501': 'd2a75d83345690cfa33687392e9ae3f0570752fbede5115b23807fd09428baff',
  'en-502': 'eb544cef6d6c2615c34e182ce89164222e1232454a10d7fca209eb1288a51175',
  'en-503': '301d852f80a710230ab6278c27085f7d70ce8ab172bdcce4fd0a87177ab33465',
  'en-504': '1e1e94ef0fe5fac5b1940acab690f02472ef812633a01b5480f55fd993d41f3d',
};

/** 0.7.0, die erste Fassung mit dem Namen Tyto: neues Logo, neue Farben, runde Ecken. */
const SINCE_TYTO: Record<string, string> = {
  'de-400': '79537157f0c3b197e3dffb0df21931aa9ebc145cbf6ea3174c48408e1f6e5c6e',
  'de-401': 'e3e4c180644bf0c76a86daca1157c4ef2638a0a6e333a736ff8b8840fb8f0c56',
  'de-403': '4153744999ea839d901a200ebc5d03914b076102b5db434449b0f3d2cceee1c8',
  'de-404': '5bf6c148e48c17e9e94c6aea22c7138a9db0dc3586cb1cd5c535d38706906c37',
  'de-405': 'e76c12460400adfa5017a0c2f2bb66a429d233631e16b4acdef67879c6671c02',
  'de-408': '7ddfc223ad39ca5b7135c562bcca424b152f2238b5c190cbfba7129adf0fc1fd',
  'de-410': '5b93091e5e77cc0ed157ac8ba07ac77fbcec8360e086836b4ed3e5fab09ef6ae',
  'de-413': '89e15c024ef519be7f16f5f79cacfebb88eb68081186d2dd5b02b4dcaf4f973b',
  'de-429': 'f67a9b67dd52dc1124a72d58677842dd504341954f92797ea64d418e71882c8f',
  'de-500': '2fed0a81a5e652f2b28d667c80db026d3fbfa2813196ed973ea45089560acb65',
  'de-501': 'f328eedec9417575d751fa31ef5622c94d35509b77c818c4e79b72bda48f059d',
  'de-502': 'd0df7f41006fb1bf3929d6bf3898f7ed8f020548d69cc66a3c7dc06e554e31b5',
  'de-503': 'a95116fd9e94b6669e98478cf840d2848035fa3a7c94f2498611bc43ddcb0ebe',
  'de-504': '8628dc1ffa17405f2411b3d199f850c157e55f6a69612051c45ebaf7b7ac5870',
  'en-400': 'e09a5d5aa6fac0e98eaa8498aefc7b04d1f3c6ac1bf0081937b8f614e09258c7',
  'en-401': '05ac33707963cca274438ed852ea134c609e57cde38588ae77fa0d5512a4c870',
  'en-403': '17d642a107cd40f683d3c809523cf687210517351a404d2dbebddc36a6d58f09',
  'en-404': 'ea322a112e8b225858e180ac96ee4deb887e4c776cc20c3f706d0c26a8361828',
  'en-405': '33c01404a705ee613a132e2a637fe5cba778a1937f2ec088ba69030deb721538',
  'en-408': '5357d15e292b4b98744354d91771cf575041f6187f172ae26a1952263ef8c156',
  'en-410': '963ffc94871965af0c446392369ca251f4b64b688c65a6b3d269889f9bd06367',
  'en-413': 'ac390446ce2947c587fe1202598677eaa76f47f83f5d9f5042dd52bf0b6b9868',
  'en-429': '6e88915ac63a9ee94d4df32fb1e1856507167369c418ca773b40c65fb0f4cb54',
  'en-500': '6f8ee9643c2c66d75d337fdbb4b83d54f1a9b042a6df66a40671b2a8d6717e92',
  'en-501': '9273a6c5716ff20285fb4cb7f125bf1605ce0df9bc1bc93ddcc7d9f33b4b7819',
  'en-502': '52cd3aa0594ecc40b57513b436f59a72e684ee59955a7a40051f2653f340bcfb',
  'en-503': 'a2193116b579f6e94fee490a004722a85f09651d1df1eb1fb8b4d3de899fb1d2',
  'en-504': 'd3bd3d27f1a448918bf2f2dd43dfaf6162f064601f32d8a26c797dfaf56dcb3f',
};

/** Seit 0.7.1: „Zurück“ nur noch, wo es eine Seite davor gibt. */
const SINCE_0_7_1: Record<string, string> = {
  'de-400': '60a0878b1580818e61b2505c48e945827b1f9d756a8dc05e60f8bdbc1159d566',
  'de-401': '3df2b43bb1765a06fdeb1e91790ee05c7ac97904f2821bacd37fbd600c04d7f9',
  'de-403': '85a94f8ca4f715f8ed7f48f8289ebecabc36db9e81c3cf17bb415c46faa49de3',
  'de-404': '761c97c213943ffd25d2e9db5fcec7155fb75c00a6a26775ea7e3092b7e3cb5d',
  'de-405': 'e45178b841a8e2a50952e0e19cec5389d64d46398aba9f3f36ad14296782397f',
  'de-408': 'f80cf514cd9165c8c56d0b2207f2cf07c6069a136a240a550928e59301502c72',
  'de-410': 'cbb00260f5f426fffb9bf5bcb32b62470204bf7933ebcb28b43922f3fe139115',
  'de-413': '98a370b9add2ecb5b8b1b7117bef57be1f68820f84b7a8f46edc640ce0e715d1',
  'de-429': '7e7d006f0cafc3cc1e9afec56dfada4b596f4f842d262552522502b5cf6ff373',
  'de-500': '957803904c9e94fb8379de8cee4db18a244b955e0362ccc7aff113107d65d768',
  'de-501': 'c6ddbfb6565c422cb70b18d3b0979159b3dac6f3e107eb1c935a9e3d382a8b9f',
  'de-502': '94b9b6a42031768bbddb3456b261749c8a6cb37c6b268e5660388bc8c2e2ccfe',
  'de-503': '2d5b93f4c79a7ef98a25a7f997dc87d9380a5d8a0069b511c6fd772e7ef9cc29',
  'de-504': 'b062f2ae5394a21ae36419cb138d82bb02dd4e27decc1963afb75ce5c56ecee2',
  'en-400': 'ed899880790fc23acec205fff7940f8f1ad4f03a074f11a5c3189bfe1b90ae2f',
  'en-401': '7a765c86798dc74146a8607cf8fd08dfa3f78f097cd9b6e77d65a718cc1c26b0',
  'en-403': 'a729568cad8f5401c512c78acf6b463448425f39031add047b8425817f5f8feb',
  'en-404': '53ed611e79879ca0a50698566ae6a9821e83dc77c7d9a33364343275922ed6c4',
  'en-405': '290b719292ea6175d37c19302c834b3d921e657eac10e2a3a831bf0f4135a059',
  'en-408': 'e99880cd9f6a99fdd86f3a655c6905b728f1b1567cf6be79eb134df6b0e37da3',
  'en-410': '3cf885ac9156473bc652b49103fad8c9f38e0b5449c1a600aedd95521c9d9432',
  'en-413': 'aa23231d2d2d90f5a23d15e68d27d867e97f464dfa287bd5d058e6fa0513900a',
  'en-429': '51687657b4ecb5f3916c3340adfcaedda797fffcde5893be97f1244068c1ce0f',
  'en-500': '5aa65a760b67ad8208748885f6d94cc3ef5c8527d3a64dbae90e0e6e7ad085ce',
  'en-501': 'a54db0968ac27f93bbbeb3ba14fad8d614886f464e2031123cd93cf2d522b1a7',
  'en-502': '1b5d4a95df4c3c311f48f8d6406f3d6ac3bdc2e0009ac2c7476554b663f9c770',
  'en-503': '37338f832e6771d8a674757a5f7c3182b6e077d567a29ead8c894f12bec5fcba',
  'en-504': 'dbf1ff3c14d5ae5f26ae46e7dc71d1efdeb1aeeb15b851559faca94a29784cbd',
};

const FORMER_STANDARD = new Set(
  [UNTIL_0_5, SINCE_0_6, SINCE_TYTO, SINCE_0_7_1].flatMap((pages) => Object.values(pages))
);

/** Ob eine Datei Byte für Byte eine Standardseite einer früheren oder der jetzigen Fassung ist. */
export function isFormerStandardPage(digest: string): boolean {
  return FORMER_STANDARD.has(digest);
}
