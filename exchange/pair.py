"""Create public mTLS certificates for two fresh public keys on a trusted local machine."""
from pathlib import Path
from datetime import datetime, timedelta, timezone
import argparse
import hashlib
import json

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID


def name(cn):
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])


def issue(one, two, target):
    public = [p.read_bytes() for p in (one, two)]
    keys = [serialization.load_pem_public_key(data) for data in public]
    if not all(isinstance(k, ec.EllipticCurvePublicKey) and isinstance(k.curve, ec.SECP256R1)
               for k in keys) or keys[0].public_numbers() == keys[1].public_numbers():
        raise ValueError('Two distinct P-256 public keys are required')
    issuer = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    owner = name('Local exchange pair')

    def certificate(subject, key, ca=False):
        b = (x509.CertificateBuilder().subject_name(subject).issuer_name(owner)
             .public_key(key).serial_number(x509.random_serial_number())
             .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=90))
             .add_extension(x509.BasicConstraints(ca, 0 if ca else None), critical=True)
             .add_extension(x509.KeyUsage(True, False, False, False, False, ca, ca, False, False),
                            critical=True)
             .add_extension(x509.SubjectKeyIdentifier.from_public_key(key), critical=False)
             .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(issuer.public_key()), critical=False))
        if not ca:
            b = b.add_extension(x509.SubjectAlternativeName([x509.DNSName('exchange.invalid')]), False)
            b = b.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH,
                                                      ExtendedKeyUsageOID.CLIENT_AUTH]), False)
        return b.sign(issuer, hashes.SHA256()).public_bytes(serialization.Encoding.PEM).decode()

    # The CA key is ephemeral. The two endpoint private keys never leave their devices.
    doc = dict(ca=certificate(owner, issuer.public_key(), True),
               devices=[certificate(name('Endpoint '+str(i+1)), k) for i, k in enumerate(keys)])
    body = json.dumps(doc, separators=(',', ':')).encode()
    with target.open('xb') as f:
        f.write(body)
    for raw in public:
        print('Public key SHA-256', hashlib.sha256(raw).hexdigest())
    print('Pair SHA-256', hashlib.sha256(body).hexdigest())


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('first', type=Path)
    p.add_argument('second', type=Path)
    p.add_argument('output', type=Path)
    args = p.parse_args()
    issue(args.first, args.second, args.output)
